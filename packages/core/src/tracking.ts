import { getTitlesByIds } from "@sofa/db/queries/discovery";
import { getAutoShareGroupIds, getUsersByIds, insertSharedTitle } from "@sofa/db/queries/groups";
import { getTitleById } from "@sofa/db/queries/title";
import {
  batchInsertEpisodeWatchesTransaction,
  countDistinctEpisodeWatches,
  countMovieWatches,
  deleteAllEpisodeWatchesForTitle,
  deleteEpisodeEventsForEveryone,
  deleteEpisodeWatch,
  deleteEpisodeWatchById,
  deleteEpisodeWatches,
  deleteMovieEventsForEveryone,
  deleteMovieWatchById,
  deleteMovieWatches,
  deleteRating,
  deleteTitleStatus,
  getAllEpisodeIdsForTitle,
  getEpisodeProgressByTitleIds as getEpisodeProgressByTitleIdsQuery,
  getEpisodeTitleId,
  getEpisodeTitleIds,
  getEpisodeWatchHistory,
  getEventParticipantIds,
  getMovieWatchHistory,
  getSeasonById,
  getSeasonEpisodeIds,
  getTitleStatus,
  getUserStatusesByTitleIds as getUserStatusesByTitleIdsQuery,
  getUserTitleInfo as getUserTitleInfoQuery,
  insertEpisodeWatch,
  insertMovieWatch,
  upsertRating,
  deleteWatchEventForEveryone,
  upsertTitleStatus,
} from "@sofa/db/queries/tracking";

import type { DisplayStatus } from "./display-status";
import { getDisplayStatus } from "./display-status";

type WatchSource = "manual" | "import" | "plex" | "jellyfin" | "emby";

/**
 * Options for logging a watch. `participantIds` are the users who watched;
 * the acting user is always one of them. Validate them with
 * `resolveWatchParticipants` (groups) before passing them in.
 */
export interface LogWatchOptions {
  participantIds?: string[];
}

function participantsOf(userId: string, options?: LogWatchOptions): string[] {
  return [...new Set([userId, ...(options?.participantIds ?? [])])];
}

/**
 * Set `userId`'s status. `actorUserId` is who made the change, if not the user.
 *
 * When the user adds a title to their library themself (not through an
 * import, a media server or another group member), it is shared with every
 * group in which they turned on auto-sharing.
 */
export function setTitleStatus(
  userId: string,
  titleId: string,
  status: "watchlist" | "in_progress" | "completed",
  source: WatchSource = "manual",
  addedAt?: Date,
  actorUserId: string = userId,
) {
  const isNew = !getTitleStatus(userId, titleId);
  upsertTitleStatus(userId, titleId, status, addedAt, actorUserId);
  if (isNew && source === "manual" && actorUserId === userId) {
    const now = new Date();
    for (const groupId of getAutoShareGroupIds(userId)) {
      insertSharedTitle(groupId, titleId, userId, now);
    }
  }
}

export function removeTitleStatus(userId: string, titleId: string) {
  deleteTitleStatus(userId, titleId);
}

export function logMovieWatch(
  userId: string,
  titleId: string,
  source: WatchSource = "manual",
  watchedAt?: Date,
  options?: LogWatchOptions,
) {
  const now = watchedAt ?? new Date();
  const participants = participantsOf(userId, options);
  insertMovieWatch(userId, titleId, now, source, participants);

  // Auto-set status to completed
  for (const participantId of participants) {
    const existing = getTitleStatus(participantId, titleId);
    if (!existing || existing.status !== "completed") {
      setTitleStatus(participantId, titleId, "completed", source, undefined, userId);
    }
  }
}

export function logEpisodeWatch(
  userId: string,
  episodeId: string,
  source: WatchSource = "manual",
  watchedAt?: Date,
  options?: LogWatchOptions,
) {
  const now = watchedAt ?? new Date();
  const participants = participantsOf(userId, options);
  insertEpisodeWatch(userId, episodeId, now, source, participants);

  // Find the title for this episode
  const titleId = getEpisodeTitleId(episodeId);
  if (!titleId) return;

  // Auto-set status to in_progress if not set or still on watchlist
  for (const participantId of participants) {
    const existing = getTitleStatus(participantId, titleId);
    if (!existing || existing.status === "watchlist") {
      setTitleStatus(participantId, titleId, "in_progress", source, undefined, userId);
    }
  }
}

export function logEpisodeWatchBatch(
  userId: string,
  episodeIds: string[],
  source: WatchSource = "manual",
  watchedAt?: Date,
  options?: LogWatchOptions,
) {
  if (episodeIds.length === 0) return;

  const participants = participantsOf(userId, options);
  batchInsertEpisodeWatchesTransaction(userId, episodeIds, source, watchedAt, participants);

  // Auto-set title status to in_progress for affected titles
  const episodeTitleMap = getEpisodeTitleIds(episodeIds);
  const titleIds = new Set(episodeTitleMap.values());
  for (const titleId of titleIds) {
    for (const participantId of participants) {
      const existing = getTitleStatus(participantId, titleId);
      if (!existing || existing.status === "watchlist") {
        setTitleStatus(participantId, titleId, "in_progress", source, undefined, userId);
      }
    }
  }
}

export function markAllEpisodesWatched(
  userId: string,
  titleId: string,
  source: WatchSource = "manual",
  options?: LogWatchOptions,
) {
  const title = getTitleById(titleId);
  if (!title || title.type !== "tv") return;

  const participants = participantsOf(userId, options);
  const epIds = getAllEpisodeIdsForTitle(titleId);
  batchInsertEpisodeWatchesTransaction(userId, epIds, source, new Date(), participants);

  // TV never stores 'completed' — set in_progress and let display status derive the rest
  for (const participantId of participants) {
    setTitleStatus(participantId, titleId, "in_progress", source, undefined, userId);
  }
}

/** After removing episode watches: an in-progress show with none left goes back to watchlist. */
function downgradeShowIfNoEpisodeWatches(userId: string, titleId: string) {
  const existing = getTitleStatus(userId, titleId);
  if (!existing || existing.status !== "in_progress") return;

  // If no episodes remain watched, downgrade to watchlist
  const epIds = getAllEpisodeIdsForTitle(titleId);
  const watchCount = countDistinctEpisodeWatches(userId, epIds);
  if (watchCount === 0) {
    setTitleStatus(userId, titleId, "watchlist");
  }
}

/** After removing all movie watches: a tracked movie falls back to watchlist. */
function resetMovieToWatchlist(userId: string, titleId: string) {
  const existing = getTitleStatus(userId, titleId);
  if (existing && existing.status !== "watchlist") {
    setTitleStatus(userId, titleId, "watchlist");
  }
}

/** Options for removing watches. */
export interface UnwatchOptions {
  /**
   * Delete the whole watch events, for every participant, instead of only
   * removing the user from them.
   */
  forEveryone?: boolean;
}

function afterEpisodeEventsRemoved(userIds: string[], titleId: string | null) {
  if (!titleId) return;
  for (const userId of userIds) downgradeShowIfNoEpisodeWatches(userId, titleId);
}

function afterMovieEventsRemoved(userIds: string[], titleId: string) {
  for (const userId of userIds) {
    if (countMovieWatches(userId, titleId) === 0) resetMovieToWatchlist(userId, titleId);
  }
}

export function unwatchEpisode(userId: string, episodeId: string, options?: UnwatchOptions) {
  const affected = options?.forEveryone
    ? deleteEpisodeEventsForEveryone(userId, [episodeId])
    : (deleteEpisodeWatch(userId, episodeId), [userId]);
  afterEpisodeEventsRemoved(affected, getEpisodeTitleId(episodeId));
}

export function unwatchSeason(userId: string, seasonId: string, options?: UnwatchOptions) {
  const epIds = getSeasonEpisodeIds(seasonId);
  let affected = [userId];
  if (epIds.length > 0) {
    if (options?.forEveryone) affected = deleteEpisodeEventsForEveryone(userId, epIds);
    else deleteEpisodeWatches(userId, epIds);
  }

  const season = getSeasonById(seasonId);
  afterEpisodeEventsRemoved(affected, season?.titleId ?? null);
}

export function unwatchMovie(userId: string, titleId: string, options?: UnwatchOptions) {
  if (options?.forEveryone) {
    afterMovieEventsRemoved(deleteMovieEventsForEveryone(userId, titleId), titleId);
    return;
  }
  deleteMovieWatches(userId, titleId);
  resetMovieToWatchlist(userId, titleId);
}

/**
 * Remove a single watch owned by the user: their participation, or with
 * `forEveryone` the whole event. Returns false if it doesn't exist or isn't theirs.
 */
export function deleteWatch(
  userId: string,
  kind: "movie" | "episode",
  watchId: string,
  options?: UnwatchOptions,
): boolean {
  if (options?.forEveryone) {
    const deleted = deleteWatchEventForEveryone(userId, kind, watchId);
    if (!deleted) return false;
    if (kind === "movie") afterMovieEventsRemoved(deleted.userIds, deleted.itemId);
    else afterEpisodeEventsRemoved(deleted.userIds, getEpisodeTitleId(deleted.itemId));
    return true;
  }

  if (kind === "movie") {
    const deleted = deleteMovieWatchById(userId, watchId);
    if (!deleted) return false;
    afterMovieEventsRemoved([userId], deleted.titleId);
    return true;
  }

  const deleted = deleteEpisodeWatchById(userId, watchId);
  if (!deleted) return false;
  afterEpisodeEventsRemoved([userId], getEpisodeTitleId(deleted.episodeId));
  return true;
}

/** Log a manual watch at a given time. `id` is a movie title id or an episode id. */
export function logWatchAt(
  userId: string,
  kind: "movie" | "episode",
  id: string,
  watchedAt: Date,
  options?: LogWatchOptions,
): "ok" | "not_found" {
  if (kind === "movie") {
    const title = getTitleById(id);
    if (!title || title.type !== "movie") return "not_found";
    logMovieWatch(userId, id, "manual", watchedAt, options);
    return "ok";
  }

  if (!getEpisodeTitleId(id)) return "not_found";
  logEpisodeWatch(userId, id, "manual", watchedAt, options);
  return "ok";
}

export function unwatchSeries(userId: string, titleId: string, options?: UnwatchOptions) {
  if (options?.forEveryone) {
    const affected = deleteEpisodeEventsForEveryone(userId, getAllEpisodeIdsForTitle(titleId));
    afterEpisodeEventsRemoved(
      affected.filter((id) => id !== userId),
      titleId,
    );
  } else {
    deleteAllEpisodeWatchesForTitle(userId, titleId);
  }

  const existing = getTitleStatus(userId, titleId);
  if (existing && existing.status !== "watchlist") {
    setTitleStatus(userId, titleId, "watchlist");
  }
}

/** The title an id of a watch scope belongs to (movie/series: itself). */
export function getTitleIdForWatchScope(
  scope: "movie" | "episode" | "season" | "series",
  id: string,
): string | null {
  if (scope === "episode") return getEpisodeTitleId(id);
  if (scope === "season") return getSeasonById(id)?.titleId ?? null;
  return id;
}

export function rateTitleStars(
  userId: string,
  titleId: string,
  ratingStars: number,
  ratedAt?: Date,
) {
  const now = ratedAt ?? new Date();
  if (ratingStars === 0) {
    deleteRating(userId, titleId);
    return;
  }
  upsertRating(userId, titleId, ratingStars, now);
}

export function getUserStatusesByTitleIds(
  userId: string,
  titleIds: string[],
): Record<string, "watchlist" | "in_progress" | "completed"> {
  if (titleIds.length === 0) return {};

  const rows = getUserStatusesByTitleIdsQuery(userId, titleIds);

  const result: Record<string, "watchlist" | "in_progress" | "completed"> = {};
  for (const row of rows) {
    result[row.titleId] = row.status as "watchlist" | "in_progress" | "completed";
  }
  return result;
}

/**
 * Derive display statuses for a set of titles.
 * Resolves stored status + episode progress + TMDB show status into display status.
 */
export function getDisplayStatusesByTitleIds(
  userId: string,
  titleIds: string[],
): Record<string, DisplayStatus> {
  if (titleIds.length === 0) return {};

  const storedStatuses = getUserStatusesByTitleIds(userId, titleIds);
  const statusEntries = Object.entries(storedStatuses);
  if (statusEntries.length === 0) return {};

  // Find TV titles with in_progress status that need episode progress resolution
  const tvInProgressIds = statusEntries
    .filter(([, status]) => status === "in_progress")
    .map(([id]) => id);

  // Fetch title data for type + TMDB status
  const trackedIds = statusEntries.map(([id]) => id);
  const titles = getTitlesByIds(trackedIds);
  const titleMap = new Map(titles.map((t) => [t.id, t]));

  // Fetch episode progress for TV in_progress titles
  const episodeProgress =
    tvInProgressIds.length > 0 ? getEpisodeProgressByTitleIds(userId, tvInProgressIds) : {};

  const result: Record<string, DisplayStatus> = {};
  for (const [titleId, storedStatus] of statusEntries) {
    const title = titleMap.get(titleId);
    const titleType = (title?.type ?? "movie") as "movie" | "tv";
    const tmdbStatus = title?.status ?? null;
    const progress = episodeProgress[titleId] ?? null;

    result[titleId] = getDisplayStatus(storedStatus, titleType, tmdbStatus, progress);
  }
  return result;
}

export function getEpisodeProgressByTitleIds(
  userId: string,
  titleIds: string[],
): Record<string, { watched: number; total: number }> {
  if (titleIds.length === 0) return {};

  const rows = getEpisodeProgressByTitleIdsQuery(userId, titleIds);

  const result: Record<string, { watched: number; total: number }> = {};
  for (const row of rows) {
    if (row.watchedEpisodes > 0) {
      result[row.titleId] = {
        watched: row.watchedEpisodes,
        total: row.totalEpisodes,
      };
    }
  }
  return result;
}

export function getUserTitleInfo(userId: string, titleId: string) {
  return getUserTitleInfoQuery(userId, titleId);
}

export function quickAddTitle(
  userId: string,
  titleId: string,
): { id: string; tmdbId: number; type: string; alreadyAdded: boolean } | null {
  const title = getTitleById(titleId);
  if (!title) return null;

  const existing = getTitleStatus(userId, titleId);

  if (!existing) {
    setTitleStatus(userId, titleId, "watchlist");
  }

  return { id: title.id, tmdbId: title.tmdbId, type: title.type, alreadyAdded: !!existing };
}

export function watchSeason(userId: string, seasonId: string, options?: LogWatchOptions): void {
  logEpisodeWatchBatch(userId, getSeasonEpisodeIds(seasonId), "manual", undefined, options);
}

// ─── Watch history timeline ─────────────────────────────────────────

interface WatchHistoryCursorKey {
  /** watchedAt in epoch ms */
  t: number;
  /** watch row id */
  i: string;
}

function encodeWatchHistoryCursor(key: WatchHistoryCursorKey): string {
  return Buffer.from(JSON.stringify(key), "utf8").toString("base64url");
}

function decodeWatchHistoryCursor(cursor: string): WatchHistoryCursorKey | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      typeof parsed?.t !== "number" ||
      !Number.isFinite(parsed.t) ||
      typeof parsed?.i !== "string"
    ) {
      return null;
    }
    return { t: parsed.t, i: parsed.i };
  } catch {
    return null;
  }
}

export interface WatchHistoryPerson {
  id: string;
  name: string;
  image: string | null;
}

export interface WatchHistoryEntry {
  watchId: string;
  /** The watch event; shared by every participant's entry. */
  eventId: string;
  kind: "movie" | "episode";
  watchedAt: Date;
  source: WatchSource;
  /** Who logged the watch. Null if unknown (account deleted). */
  actorUserId: string | null;
  /** Everyone who took part, including the user. */
  participants: WatchHistoryPerson[];
  title: {
    id: string;
    title: string;
    type: "movie" | "tv";
    posterPath: string | null;
    posterThumbHash: string | null;
  };
  episode: {
    id: string;
    seasonNumber: number;
    episodeNumber: number;
    name: string | null;
  } | null;
}

/**
 * One page of the user's watch history (movies + episodes merged), newest first.
 * Keyset-paginated on (watchedAt desc, id desc). Image paths are raw DB paths.
 */
export function listWatchHistory(
  userId: string,
  input: { limit: number; cursor?: string; type?: "movie" | "tv"; source?: WatchSource },
): { items: WatchHistoryEntry[]; nextCursor: string | null } {
  const { limit, type, source } = input;
  const key = input.cursor ? decodeWatchHistoryCursor(input.cursor) : null;
  const opts = {
    limit: limit + 1,
    source,
    before: key ? { watchedAt: new Date(key.t), id: key.i } : undefined,
  };

  const entries: WatchHistoryEntry[] = [];

  if (type !== "tv") {
    for (const r of getMovieWatchHistory(userId, opts)) {
      entries.push({
        watchId: r.watchId,
        eventId: r.eventId,
        kind: "movie",
        watchedAt: r.watchedAt,
        source: r.source,
        actorUserId: r.actorUserId,
        participants: [],
        title: {
          id: r.titleId,
          title: r.title,
          type: r.type,
          posterPath: r.posterPath,
          posterThumbHash: r.posterThumbHash,
        },
        episode: null,
      });
    }
  }

  if (type !== "movie") {
    for (const r of getEpisodeWatchHistory(userId, opts)) {
      entries.push({
        watchId: r.watchId,
        eventId: r.eventId,
        kind: "episode",
        watchedAt: r.watchedAt,
        source: r.source,
        actorUserId: r.actorUserId,
        participants: [],
        title: {
          id: r.titleId,
          title: r.title,
          type: r.type,
          posterPath: r.posterPath,
          posterThumbHash: r.posterThumbHash,
        },
        episode: {
          id: r.episodeId,
          seasonNumber: r.seasonNumber,
          episodeNumber: r.episodeNumber,
          name: r.episodeName,
        },
      });
    }
  }

  entries.sort(
    (a, b) =>
      b.watchedAt.getTime() - a.watchedAt.getTime() ||
      (a.watchId < b.watchId ? 1 : a.watchId > b.watchId ? -1 : 0),
  );

  const hasMore = entries.length > limit;
  const items = entries.slice(0, limit);
  addParticipants(items);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeWatchHistoryCursor({ t: last.watchedAt.getTime(), i: last.watchId })
        : null,
  };
}

/** Fill in `participants` for history entries (one query per kind plus one for users). */
function addParticipants(items: WatchHistoryEntry[]) {
  const byKind = (kind: "movie" | "episode") =>
    getEventParticipantIds(
      kind,
      items.filter((i) => i.kind === kind).map((i) => i.eventId),
    );
  const movie = byKind("movie");
  const episode = byKind("episode");
  const userIds = new Set([...movie.values(), ...episode.values()].flat());
  const people = new Map(getUsersByIds([...userIds]).map((u) => [u.id, u]));
  for (const item of items) {
    const ids = (item.kind === "movie" ? movie : episode).get(item.eventId) ?? [];
    item.participants = ids.flatMap((id) => {
      const person = people.get(id);
      return person ? [{ id: person.id, name: person.name, image: person.image ?? null }] : [];
    });
  }
}
