import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";

import { localDateString } from "@sofa/config";

import { db } from "../client";
import {
  episodeWatchEvents,
  episodeWatchParticipants,
  episodes,
  movieWatchEvents,
  movieWatchParticipants,
  seasons,
  titles,
  userEpisodeWatches,
  userMovieWatches,
  userRatings,
  userTitleStatus,
} from "../schema";

/**
 * Set a user's status for a title. `actorUserId` is who made the change; when
 * it is someone else (a group member), it is recorded on the row.
 */
export function upsertTitleStatus(
  userId: string,
  titleId: string,
  status: "watchlist" | "in_progress" | "completed",
  addedAt?: Date,
  actorUserId: string = userId,
): void {
  const now = addedAt ?? new Date();
  const byOther = actorUserId === userId ? null : actorUserId;
  db.insert(userTitleStatus)
    .values({
      userId,
      titleId,
      status,
      addedAt: now,
      updatedAt: now,
      addedByUserId: byOther,
      updatedByUserId: byOther,
    })
    .onConflictDoUpdate({
      target: [userTitleStatus.userId, userTitleStatus.titleId],
      set: { status, updatedAt: now, updatedByUserId: byOther },
    })
    .run();
}

export function deleteTitleStatus(userId: string, titleId: string): void {
  db.delete(userTitleStatus)
    .where(and(eq(userTitleStatus.userId, userId), eq(userTitleStatus.titleId, titleId)))
    .run();
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type WatchSource = "manual" | "import" | "plex" | "jellyfin" | "emby";

export interface WatchEventInput {
  watchedAt: Date;
  source: WatchSource;
  /** Who logged the event. */
  actorUserId: string;
  /** Who watched. Must not be empty. */
  participantIds: string[];
}

/**
 * The distinct participants of a new event. An event without participants
 * would never be cleaned up: the trigger that deletes events only runs when a
 * participant is deleted.
 */
function uniqueParticipants(participantIds: string[]): Set<string> {
  const ids = new Set(participantIds);
  if (ids.size === 0) throw new Error("A watch event needs at least one participant");
  return ids;
}

/** Record one viewing of a movie and its participants. Returns the event id. */
export function insertMovieWatchEventTx(tx: Tx, titleId: string, input: WatchEventInput): string {
  const { watchedAt, source, actorUserId } = input;
  const participantIds = uniqueParticipants(input.participantIds);
  const event = tx
    .insert(movieWatchEvents)
    .values({ titleId, watchedAt, source, actorUserId })
    .returning({ id: movieWatchEvents.id })
    .get();
  for (const userId of participantIds) {
    tx.insert(movieWatchParticipants)
      .values({ eventId: event.id, userId, titleId, watchedAt })
      .run();
  }
  return event.id;
}

/** Record one viewing of an episode and its participants. Returns the event id. */
export function insertEpisodeWatchEventTx(
  tx: Tx,
  episodeId: string,
  input: WatchEventInput,
): string {
  const { watchedAt, source, actorUserId } = input;
  const participantIds = uniqueParticipants(input.participantIds);
  const event = tx
    .insert(episodeWatchEvents)
    .values({ episodeId, watchedAt, source, actorUserId })
    .returning({ id: episodeWatchEvents.id })
    .get();
  for (const userId of participantIds) {
    tx.insert(episodeWatchParticipants)
      .values({ eventId: event.id, userId, episodeId, watchedAt })
      .run();
  }
  return event.id;
}

/** Log one movie watch. `participantIds` defaults to the actor alone. */
export function insertMovieWatch(
  userId: string,
  titleId: string,
  watchedAt: Date,
  source: WatchSource,
  participantIds: string[] = [userId],
): void {
  db.transaction((tx) => {
    insertMovieWatchEventTx(tx, titleId, {
      watchedAt,
      source,
      actorUserId: userId,
      participantIds,
    });
  });
}

/** Log one episode watch. `participantIds` defaults to the actor alone. */
export function insertEpisodeWatch(
  userId: string,
  episodeId: string,
  watchedAt: Date,
  source: WatchSource,
  participantIds: string[] = [userId],
): void {
  db.transaction((tx) => {
    insertEpisodeWatchEventTx(tx, episodeId, {
      watchedAt,
      source,
      actorUserId: userId,
      participantIds,
    });
  });
}

export function getTitleStatus(userId: string, titleId: string) {
  return db
    .select()
    .from(userTitleStatus)
    .where(and(eq(userTitleStatus.userId, userId), eq(userTitleStatus.titleId, titleId)))
    .get();
}

export function getEpisodeTitleId(episodeId: string): string | null {
  const row = db
    .select({ titleId: seasons.titleId })
    .from(episodes)
    .innerJoin(seasons, eq(episodes.seasonId, seasons.id))
    .where(eq(episodes.id, episodeId))
    .get();
  return row?.titleId ?? null;
}

export function getEpisodeTitleIds(episodeIds: string[]): Map<string, string> {
  if (episodeIds.length === 0) return new Map();
  const rows = db
    .select({ episodeId: episodes.id, titleId: seasons.titleId })
    .from(episodes)
    .innerJoin(seasons, eq(episodes.seasonId, seasons.id))
    .where(inArray(episodes.id, episodeIds))
    .all();
  return new Map(rows.map((r) => [r.episodeId, r.titleId]));
}

/**
 * Mark episodes as watched for the actor and `participantIds` (default: the
 * actor alone). Bulk marking records state, not rewatches: an episode gets one
 * event whose participants are those who haven't watched it yet, or none if
 * everyone has. Each participant's show moves to in_progress if it was unset
 * or on the watchlist.
 */
export function batchInsertEpisodeWatchesTransaction(
  userId: string,
  episodeIds: string[],
  source: WatchSource,
  watchedAt?: Date,
  participantIds: string[] = [userId],
): { titleId: string | null } {
  if (episodeIds.length === 0) return { titleId: null };

  let resultTitleId: string | null = null;
  const people = [...new Set(participantIds)];

  db.transaction((tx) => {
    const now = watchedAt ?? new Date();

    const watched = new Set(
      tx
        .select({ userId: userEpisodeWatches.userId, episodeId: userEpisodeWatches.episodeId })
        .from(userEpisodeWatches)
        .where(
          and(
            inArray(userEpisodeWatches.userId, people),
            inArray(userEpisodeWatches.episodeId, episodeIds),
          ),
        )
        .all()
        .map((w) => `${w.userId}:${w.episodeId}`),
    );

    for (const episodeId of new Set(episodeIds)) {
      const missing = people.filter((p) => !watched.has(`${p}:${episodeId}`));
      if (missing.length === 0) continue;
      insertEpisodeWatchEventTx(tx, episodeId, {
        watchedAt: now,
        source,
        actorUserId: userId,
        participantIds: missing,
      });
    }

    const eps = tx.select().from(episodes).where(inArray(episodes.id, episodeIds)).all();
    if (eps.length === 0) return;

    const seasonIds = [...new Set(eps.map((e) => e.seasonId))];
    const seasonRows = tx.select().from(seasons).where(inArray(seasons.id, seasonIds)).all();
    if (seasonRows.length === 0) return;

    const { titleId } = seasonRows[0];
    resultTitleId = titleId;

    for (const participantId of people) {
      const existing = tx
        .select()
        .from(userTitleStatus)
        .where(and(eq(userTitleStatus.userId, participantId), eq(userTitleStatus.titleId, titleId)))
        .get();
      if (existing && existing.status !== "watchlist") continue;

      const statusNow = new Date();
      const byOther = participantId === userId ? null : userId;
      tx.insert(userTitleStatus)
        .values({
          userId: participantId,
          titleId,
          status: "in_progress",
          addedAt: statusNow,
          updatedAt: statusNow,
          addedByUserId: byOther,
          updatedByUserId: byOther,
        })
        .onConflictDoUpdate({
          target: [userTitleStatus.userId, userTitleStatus.titleId],
          set: { status: "in_progress", updatedAt: statusNow, updatedByUserId: byOther },
        })
        .run();
    }
  });

  return { titleId: resultTitleId };
}

export function getAllEpisodeIdsForTitle(titleId: string): string[] {
  return db
    .select({ id: episodes.id })
    .from(episodes)
    .innerJoin(seasons, eq(episodes.seasonId, seasons.id))
    .where(eq(seasons.titleId, titleId))
    .all()
    .map((ep) => ep.id);
}

export function countDistinctEpisodeWatches(userId: string, episodeIds: string[]): number {
  if (episodeIds.length === 0) return 0;
  const result = db
    .select({
      count: sql<number>`count(distinct ${userEpisodeWatches.episodeId})`,
    })
    .from(userEpisodeWatches)
    .where(
      and(eq(userEpisodeWatches.userId, userId), inArray(userEpisodeWatches.episodeId, episodeIds)),
    )
    .get();
  return result?.count ?? 0;
}

export function upsertRating(
  userId: string,
  titleId: string,
  ratingStars: number,
  ratedAt: Date,
): void {
  db.insert(userRatings)
    .values({ userId, titleId, ratingStars, ratedAt })
    .onConflictDoUpdate({
      target: [userRatings.userId, userRatings.titleId],
      set: { ratingStars, ratedAt },
    })
    .run();
}

export function deleteRating(userId: string, titleId: string): void {
  db.delete(userRatings)
    .where(and(eq(userRatings.userId, userId), eq(userRatings.titleId, titleId)))
    .run();
}

export function getUserStatusesByTitleIds(userId: string, titleIds: string[]) {
  if (titleIds.length === 0) return [];
  return db
    .select({
      titleId: userTitleStatus.titleId,
      status: userTitleStatus.status,
    })
    .from(userTitleStatus)
    .where(and(eq(userTitleStatus.userId, userId), inArray(userTitleStatus.titleId, titleIds)))
    .all();
}

export function getEpisodeProgressByTitleIds(userId: string, titleIds: string[]) {
  if (titleIds.length === 0) return [];
  const today = localDateString();
  return db
    .select({
      titleId: titles.id,
      totalEpisodes:
        sql<number>`count(distinct case when ${episodes.airDate} IS NOT NULL AND ${episodes.airDate} <= ${today} then ${episodes.id} end)`.as(
          "totalEpisodes",
        ),
      watchedEpisodes:
        sql<number>`count(distinct case when ${userEpisodeWatches.id} is not null AND ${episodes.airDate} IS NOT NULL AND ${episodes.airDate} <= ${today} then ${episodes.id} end)`.as(
          "watchedEpisodes",
        ),
    })
    .from(titles)
    .innerJoin(seasons, eq(seasons.titleId, titles.id))
    .innerJoin(episodes, eq(episodes.seasonId, seasons.id))
    .leftJoin(
      userEpisodeWatches,
      and(eq(userEpisodeWatches.episodeId, episodes.id), eq(userEpisodeWatches.userId, userId)),
    )
    .where(and(inArray(titles.id, titleIds), eq(titles.type, "tv")))
    .groupBy(titles.id)
    .all();
}

export function getUserTitleInfo(userId: string, titleId: string) {
  const statusRow = db
    .select({ status: userTitleStatus.status })
    .from(userTitleStatus)
    .where(and(eq(userTitleStatus.userId, userId), eq(userTitleStatus.titleId, titleId)))
    .get();

  // Ratings exist independently of library membership (rateTitleStars doesn't add a status row).
  const ratingRow = db
    .select({ ratingStars: userRatings.ratingStars })
    .from(userRatings)
    .where(and(eq(userRatings.userId, userId), eq(userRatings.titleId, titleId)))
    .get();

  const watchedEpisodeIds = db
    .selectDistinct({ episodeId: userEpisodeWatches.episodeId })
    .from(userEpisodeWatches)
    .innerJoin(episodes, eq(userEpisodeWatches.episodeId, episodes.id))
    .innerJoin(seasons, eq(episodes.seasonId, seasons.id))
    .where(and(eq(userEpisodeWatches.userId, userId), eq(seasons.titleId, titleId)))
    .all()
    .map((w) => w.episodeId);

  return {
    status: statusRow?.status ?? null,
    rating: ratingRow?.ratingStars ?? null,
    episodeWatches: watchedEpisodeIds,
  };
}

export function getSeasonEpisodes(seasonId: string) {
  return db.select().from(episodes).where(eq(episodes.seasonId, seasonId)).all();
}

export function getSeasonEpisodeIds(seasonId: string): string[] {
  return db
    .select({ id: episodes.id })
    .from(episodes)
    .where(eq(episodes.seasonId, seasonId))
    .all()
    .map((e) => e.id);
}

export function getSeasonById(seasonId: string) {
  return db.select().from(seasons).where(eq(seasons.id, seasonId)).get();
}

/**
 * Remove the user from every watch event of these episodes. Events left
 * without participants are deleted by the `episodeWatchParticipants_cleanup`
 * trigger.
 */
export function deleteEpisodeWatches(userId: string, episodeIds: string[]): void {
  if (episodeIds.length === 0) return;
  db.delete(episodeWatchParticipants)
    .where(
      and(
        eq(episodeWatchParticipants.userId, userId),
        inArray(episodeWatchParticipants.episodeId, episodeIds),
      ),
    )
    .run();
}

export function deleteEpisodeWatch(userId: string, episodeId: string): void {
  deleteEpisodeWatches(userId, [episodeId]);
}

/**
 * Remove the user from every watch event of this movie. Events left without
 * participants are deleted by the `movieWatchParticipants_cleanup` trigger.
 */
export function deleteMovieWatches(userId: string, titleId: string): void {
  db.delete(movieWatchParticipants)
    .where(
      and(eq(movieWatchParticipants.userId, userId), eq(movieWatchParticipants.titleId, titleId)),
    )
    .run();
}

/** Remove the user's participation identified by `watchId` (a participant id). */
export function deleteMovieWatchById(userId: string, watchId: string): { titleId: string } | null {
  const row = db
    .delete(movieWatchParticipants)
    .where(and(eq(movieWatchParticipants.id, watchId), eq(movieWatchParticipants.userId, userId)))
    .returning({ titleId: movieWatchParticipants.titleId })
    .get();
  return row ?? null;
}

/** Remove the user's participation identified by `watchId` (a participant id). */
export function deleteEpisodeWatchById(
  userId: string,
  watchId: string,
): { episodeId: string } | null {
  const row = db
    .delete(episodeWatchParticipants)
    .where(
      and(eq(episodeWatchParticipants.id, watchId), eq(episodeWatchParticipants.userId, userId)),
    )
    .returning({ episodeId: episodeWatchParticipants.episodeId })
    .get();
  return row ?? null;
}

export function countMovieWatches(userId: string, titleId: string): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(userMovieWatches)
    .where(and(eq(userMovieWatches.userId, userId), eq(userMovieWatches.titleId, titleId)))
    .get();
  return row?.count ?? 0;
}

export function deleteAllEpisodeWatchesForTitle(userId: string, titleId: string): void {
  const titleEpisodeIds = db
    .select({ id: episodes.id })
    .from(episodes)
    .innerJoin(seasons, eq(episodes.seasonId, seasons.id))
    .where(eq(seasons.titleId, titleId))
    .all()
    .map((r) => r.id);

  if (titleEpisodeIds.length === 0) return;
  deleteEpisodeWatches(userId, titleEpisodeIds);
}

// ─── Watch history ──────────────────────────────────────────────────

export interface WatchHistoryQueryOptions {
  limit: number;
  source?: WatchSource;
  before?: { watchedAt: Date; id: string };
}

export function getMovieWatchHistory(userId: string, opts: WatchHistoryQueryOptions) {
  const conditions = [eq(userMovieWatches.userId, userId)];
  if (opts.source) conditions.push(eq(userMovieWatches.source, opts.source));
  if (opts.before) {
    conditions.push(
      or(
        lt(userMovieWatches.watchedAt, opts.before.watchedAt),
        and(
          eq(userMovieWatches.watchedAt, opts.before.watchedAt),
          lt(userMovieWatches.id, opts.before.id),
        ),
      )!,
    );
  }
  return db
    .select({
      watchId: userMovieWatches.id,
      eventId: userMovieWatches.eventId,
      actorUserId: userMovieWatches.actorUserId,
      watchedAt: userMovieWatches.watchedAt,
      source: userMovieWatches.source,
      titleId: titles.id,
      title: titles.title,
      type: titles.type,
      posterPath: titles.posterPath,
      posterThumbHash: titles.posterThumbHash,
    })
    .from(userMovieWatches)
    .innerJoin(titles, eq(userMovieWatches.titleId, titles.id))
    .where(and(...conditions))
    .orderBy(desc(userMovieWatches.watchedAt), desc(userMovieWatches.id))
    .limit(opts.limit)
    .all();
}

export function getEpisodeWatchHistory(userId: string, opts: WatchHistoryQueryOptions) {
  const conditions = [eq(userEpisodeWatches.userId, userId)];
  if (opts.source) conditions.push(eq(userEpisodeWatches.source, opts.source));
  if (opts.before) {
    conditions.push(
      or(
        lt(userEpisodeWatches.watchedAt, opts.before.watchedAt),
        and(
          eq(userEpisodeWatches.watchedAt, opts.before.watchedAt),
          lt(userEpisodeWatches.id, opts.before.id),
        ),
      )!,
    );
  }
  return db
    .select({
      watchId: userEpisodeWatches.id,
      eventId: userEpisodeWatches.eventId,
      actorUserId: userEpisodeWatches.actorUserId,
      watchedAt: userEpisodeWatches.watchedAt,
      source: userEpisodeWatches.source,
      titleId: titles.id,
      title: titles.title,
      type: titles.type,
      posterPath: titles.posterPath,
      posterThumbHash: titles.posterThumbHash,
      episodeId: episodes.id,
      seasonNumber: seasons.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      episodeName: episodes.name,
    })
    .from(userEpisodeWatches)
    .innerJoin(episodes, eq(userEpisodeWatches.episodeId, episodes.id))
    .innerJoin(seasons, eq(episodes.seasonId, seasons.id))
    .innerJoin(titles, eq(seasons.titleId, titles.id))
    .where(and(...conditions))
    .orderBy(desc(userEpisodeWatches.watchedAt), desc(userEpisodeWatches.id))
    .limit(opts.limit)
    .all();
}

// ─── Shared watch events ────────────────────────────────────────────

/** Participants of the given events, as `eventId → user ids` (in join order). */
export function getEventParticipantIds(
  kind: "movie" | "episode",
  eventIds: string[],
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (eventIds.length === 0) return result;
  const table = kind === "movie" ? movieWatchParticipants : episodeWatchParticipants;
  const rows = db
    .select({ eventId: table.eventId, userId: table.userId })
    .from(table)
    .where(inArray(table.eventId, eventIds))
    .orderBy(table.id)
    .all();
  for (const { eventId, userId } of rows) {
    const list = result.get(eventId) ?? [];
    list.push(userId);
    result.set(eventId, list);
  }
  return result;
}

/**
 * Delete whole events ("remove for everyone"). Returns every user who took
 * part, so their statuses can be updated.
 */
function deleteEventsTx(tx: Tx, kind: "movie" | "episode", eventIds: string[]): string[] {
  if (eventIds.length === 0) return [];
  const participants = kind === "movie" ? movieWatchParticipants : episodeWatchParticipants;
  const events = kind === "movie" ? movieWatchEvents : episodeWatchEvents;
  const userIds = tx
    .selectDistinct({ userId: participants.userId })
    .from(participants)
    .where(inArray(participants.eventId, eventIds))
    .all()
    .map((r) => r.userId);
  tx.delete(events).where(inArray(events.id, eventIds)).run();
  return userIds;
}

/** Delete every event of these episodes that the user took part in. */
export function deleteEpisodeEventsForEveryone(userId: string, episodeIds: string[]): string[] {
  if (episodeIds.length === 0) return [];
  return db.transaction((tx) => {
    const eventIds = tx
      .select({ eventId: episodeWatchParticipants.eventId })
      .from(episodeWatchParticipants)
      .where(
        and(
          eq(episodeWatchParticipants.userId, userId),
          inArray(episodeWatchParticipants.episodeId, episodeIds),
        ),
      )
      .all()
      .map((r) => r.eventId);
    return deleteEventsTx(tx, "episode", eventIds);
  });
}

/** Delete every event of this movie that the user took part in. */
export function deleteMovieEventsForEveryone(userId: string, titleId: string): string[] {
  return db.transaction((tx) => {
    const eventIds = tx
      .select({ eventId: movieWatchParticipants.eventId })
      .from(movieWatchParticipants)
      .where(
        and(eq(movieWatchParticipants.userId, userId), eq(movieWatchParticipants.titleId, titleId)),
      )
      .all()
      .map((r) => r.eventId);
    return deleteEventsTx(tx, "movie", eventIds);
  });
}

/**
 * Delete the event behind one of the user's watches (`watchId` is their
 * participant id). Returns what was watched and who took part, or null if the
 * watch isn't the user's.
 */
export function deleteWatchEventForEveryone(
  userId: string,
  kind: "movie" | "episode",
  watchId: string,
): { itemId: string; userIds: string[] } | null {
  return db.transaction((tx) => {
    let row: { eventId: string; itemId: string } | undefined;
    if (kind === "movie") {
      row = tx
        .select({ eventId: movieWatchParticipants.eventId, itemId: movieWatchParticipants.titleId })
        .from(movieWatchParticipants)
        .where(
          and(eq(movieWatchParticipants.id, watchId), eq(movieWatchParticipants.userId, userId)),
        )
        .get();
    } else {
      row = tx
        .select({
          eventId: episodeWatchParticipants.eventId,
          itemId: episodeWatchParticipants.episodeId,
        })
        .from(episodeWatchParticipants)
        .where(
          and(
            eq(episodeWatchParticipants.id, watchId),
            eq(episodeWatchParticipants.userId, userId),
          ),
        )
        .get();
    }
    if (!row) return null;
    return { itemId: row.itemId, userIds: deleteEventsTx(tx, kind, [row.eventId]) };
  });
}
