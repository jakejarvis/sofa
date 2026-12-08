import { and, asc, eq, gt, inArray, isNull, ne } from "drizzle-orm";

import { db } from "../client";
import {
  episodeWatchParticipants,
  episodes,
  groupInvites,
  groupMembers,
  groupSharedTitles,
  groupTitleFollowers,
  groups,
  movieWatchParticipants,
  seasons,
  titles,
  user,
} from "../schema";

// ─── Groups and members ─────────────────────────────────────────────

export function getGroupById(groupId: string) {
  return db.select().from(groups).where(eq(groups.id, groupId)).get();
}

/** The user's group. A user is in at most one group in v1; the oldest membership wins. */
export function getGroupForUser(userId: string) {
  return db
    .select({
      id: groups.id,
      name: groups.name,
      createdBy: groups.createdBy,
      createdAt: groups.createdAt,
    })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(eq(groupMembers.userId, userId))
    .orderBy(asc(groupMembers.joinedAt))
    .limit(1)
    .get();
}

export function isGroupMember(groupId: string, userId: string): boolean {
  return !!db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .get();
}

export function getGroupMembers(groupId: string) {
  return db
    .select({
      id: user.id,
      name: user.name,
      image: user.image,
      joinedAt: groupMembers.joinedAt,
      autoShare: groupMembers.autoShare,
    })
    .from(groupMembers)
    .innerJoin(user, eq(user.id, groupMembers.userId))
    .where(eq(groupMembers.groupId, groupId))
    .orderBy(asc(groupMembers.joinedAt), asc(user.name))
    .all();
}

/** Ids of every user who shares a group with `userId`, excluding the user. */
export function getCoMemberIds(userId: string): Set<string> {
  const myGroups = db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, userId));
  const rows = db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(inArray(groupMembers.groupId, myGroups), ne(groupMembers.userId, userId)))
    .all();
  return new Set(rows.map((r) => r.userId));
}

export function getUsersByIds(userIds: string[]) {
  if (userIds.length === 0) return [];
  return db
    .select({ id: user.id, name: user.name, image: user.image })
    .from(user)
    .where(inArray(user.id, userIds))
    .all();
}

/** Create a group with its creator as the first member. */
export function insertGroup(name: string, createdBy: string, now: Date) {
  return db.transaction((tx) => {
    const group = tx.insert(groups).values({ name, createdBy, createdAt: now }).returning().get();
    tx.insert(groupMembers).values({ groupId: group.id, userId: createdBy, joinedAt: now }).run();
    return group;
  });
}

export function updateGroupName(groupId: string, name: string): void {
  db.update(groups).set({ name }).where(eq(groups.id, groupId)).run();
}

/**
 * Remove a member. Triggers drop their followed titles, and the group itself
 * once nobody is left. Returns false if they weren't a member.
 */
export function deleteGroupMember(groupId: string, userId: string): boolean {
  const row = db
    .delete(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .returning({ userId: groupMembers.userId })
    .get();
  return !!row;
}

/** Turn auto-sharing of a member's newly added titles on or off. Returns false if not a member. */
export function setMemberAutoShare(groupId: string, userId: string, autoShare: boolean): boolean {
  const row = db
    .update(groupMembers)
    .set({ autoShare })
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .returning({ userId: groupMembers.userId })
    .get();
  return !!row;
}

/** Groups in which `userId` shares the titles they add automatically. */
export function getAutoShareGroupIds(userId: string): string[] {
  return db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(and(eq(groupMembers.userId, userId), eq(groupMembers.autoShare, true)))
    .all()
    .map((r) => r.groupId);
}

// ─── Invites ────────────────────────────────────────────────────────

export function insertGroupInvite(values: {
  groupId: string;
  tokenHash: string;
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
}) {
  return db.insert(groupInvites).values(values).returning().get();
}

/** Invites that can still be used. */
export function getActiveGroupInvites(groupId: string, now: Date) {
  return db
    .select({
      id: groupInvites.id,
      createdAt: groupInvites.createdAt,
      expiresAt: groupInvites.expiresAt,
      createdBy: groupInvites.createdBy,
    })
    .from(groupInvites)
    .where(
      and(
        eq(groupInvites.groupId, groupId),
        isNull(groupInvites.usedAt),
        isNull(groupInvites.revokedAt),
        gt(groupInvites.expiresAt, now),
      ),
    )
    .orderBy(asc(groupInvites.createdAt))
    .all();
}

export function revokeGroupInvite(groupId: string, inviteId: string, now: Date): boolean {
  const row = db
    .update(groupInvites)
    .set({ revokedAt: now })
    .where(
      and(
        eq(groupInvites.id, inviteId),
        eq(groupInvites.groupId, groupId),
        isNull(groupInvites.usedAt),
        isNull(groupInvites.revokedAt),
      ),
    )
    .returning({ id: groupInvites.id })
    .get();
  return !!row;
}

export function getGroupInviteByTokenHash(tokenHash: string) {
  return db.select().from(groupInvites).where(eq(groupInvites.tokenHash, tokenHash)).get();
}

/**
 * Use an invite and add the user to its group, atomically. Returns false when
 * the invite was used, revoked or expired in the meantime.
 */
export function consumeGroupInvite(inviteId: string, userId: string, now: Date): boolean {
  return db.transaction((tx) => {
    const invite = tx
      .update(groupInvites)
      .set({ usedAt: now, usedBy: userId })
      .where(
        and(
          eq(groupInvites.id, inviteId),
          isNull(groupInvites.usedAt),
          isNull(groupInvites.revokedAt),
          gt(groupInvites.expiresAt, now),
        ),
      )
      .returning({ groupId: groupInvites.groupId })
      .get();
    if (!invite) return false;
    tx.insert(groupMembers)
      .values({ groupId: invite.groupId, userId, joinedAt: now })
      .onConflictDoNothing()
      .run();
    return true;
  });
}

// ─── Shared titles and followers ────────────────────────────────────

export function getSharedTitle(groupId: string, titleId: string) {
  return db
    .select()
    .from(groupSharedTitles)
    .where(and(eq(groupSharedTitles.groupId, groupId), eq(groupSharedTitles.titleId, titleId)))
    .get();
}

/** Share a title; every current member follows it. No-op if already shared. */
export function insertSharedTitle(groupId: string, titleId: string, sharedBy: string, now: Date) {
  db.transaction((tx) => {
    const inserted = tx
      .insert(groupSharedTitles)
      .values({ groupId, titleId, sharedBy, sharedAt: now })
      .onConflictDoNothing()
      .returning({ titleId: groupSharedTitles.titleId })
      .get();
    if (!inserted) return;
    const members = tx
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .where(eq(groupMembers.groupId, groupId))
      .all();
    for (const { userId } of members) {
      tx.insert(groupTitleFollowers)
        .values({ groupId, titleId, userId })
        .onConflictDoNothing()
        .run();
    }
  });
}

/**
 * Share many titles at once; every current member follows each newly shared
 * one. Returns how many were newly shared.
 */
export function insertSharedTitles(
  groupId: string,
  titleIds: string[],
  sharedBy: string,
  now: Date,
): number {
  if (titleIds.length === 0) return 0;
  return db.transaction((tx) => {
    const members = tx
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .where(eq(groupMembers.groupId, groupId))
      .all();
    let added = 0;
    for (const titleId of new Set(titleIds)) {
      const inserted = tx
        .insert(groupSharedTitles)
        .values({ groupId, titleId, sharedBy, sharedAt: now })
        .onConflictDoNothing()
        .returning({ titleId: groupSharedTitles.titleId })
        .get();
      if (!inserted) continue;
      added++;
      for (const { userId } of members) {
        tx.insert(groupTitleFollowers)
          .values({ groupId, titleId, userId })
          .onConflictDoNothing()
          .run();
      }
    }
    return added;
  });
}

/** Unshare many titles at once. Returns how many were shared before. */
export function deleteSharedTitles(groupId: string, titleIds: string[]): number {
  if (titleIds.length === 0) return 0;
  return db
    .delete(groupSharedTitles)
    .where(
      and(eq(groupSharedTitles.groupId, groupId), inArray(groupSharedTitles.titleId, titleIds)),
    )
    .returning({ titleId: groupSharedTitles.titleId })
    .all().length;
}

/** Unshare a title. The `groupSharedTitles_cleanup` trigger drops its followers. */
export function deleteSharedTitle(groupId: string, titleId: string): boolean {
  const row = db
    .delete(groupSharedTitles)
    .where(and(eq(groupSharedTitles.groupId, groupId), eq(groupSharedTitles.titleId, titleId)))
    .returning({ titleId: groupSharedTitles.titleId })
    .get();
  return !!row;
}

export function getSharedTitlesForGroup(groupId: string) {
  return db
    .select({
      titleId: titles.id,
      tmdbId: titles.tmdbId,
      title: titles.title,
      type: titles.type,
      posterPath: titles.posterPath,
      posterThumbHash: titles.posterThumbHash,
      sharedBy: groupSharedTitles.sharedBy,
      sharedAt: groupSharedTitles.sharedAt,
    })
    .from(groupSharedTitles)
    .innerJoin(titles, eq(titles.id, groupSharedTitles.titleId))
    .where(eq(groupSharedTitles.groupId, groupId))
    .orderBy(asc(titles.title))
    .all();
}

/** Followers per title for the given titles of a group. */
export function getFollowersByTitleIds(groupId: string, titleIds: string[]) {
  const result = new Map<string, string[]>();
  if (titleIds.length === 0) return result;
  const rows = db
    .select({ titleId: groupTitleFollowers.titleId, userId: groupTitleFollowers.userId })
    .from(groupTitleFollowers)
    .where(
      and(eq(groupTitleFollowers.groupId, groupId), inArray(groupTitleFollowers.titleId, titleIds)),
    )
    .all();
  for (const { titleId, userId } of rows) {
    const list = result.get(titleId) ?? [];
    list.push(userId);
    result.set(titleId, list);
  }
  return result;
}

export function setTitleFollower(
  groupId: string,
  titleId: string,
  userId: string,
  follow: boolean,
): void {
  if (follow) {
    db.insert(groupTitleFollowers).values({ groupId, titleId, userId }).onConflictDoNothing().run();
    return;
  }
  db.delete(groupTitleFollowers)
    .where(
      and(
        eq(groupTitleFollowers.groupId, groupId),
        eq(groupTitleFollowers.titleId, titleId),
        eq(groupTitleFollowers.userId, userId),
      ),
    )
    .run();
}

// ─── Catch-up ───────────────────────────────────────────────────────

/** Every episode watch of `userIds` on a show, oldest first. */
export function getEpisodeParticipationsForTitle(titleId: string, userIds: string[]) {
  if (userIds.length === 0) return [];
  return db
    .select({
      eventId: episodeWatchParticipants.eventId,
      userId: episodeWatchParticipants.userId,
      episodeId: episodeWatchParticipants.episodeId,
      watchedAt: episodeWatchParticipants.watchedAt,
    })
    .from(episodeWatchParticipants)
    .innerJoin(episodes, eq(episodes.id, episodeWatchParticipants.episodeId))
    .innerJoin(seasons, eq(seasons.id, episodes.seasonId))
    .where(and(eq(seasons.titleId, titleId), inArray(episodeWatchParticipants.userId, userIds)))
    .orderBy(asc(episodeWatchParticipants.watchedAt), asc(episodeWatchParticipants.id))
    .all();
}

/** Every watch of `userIds` on a movie, oldest first. */
export function getMovieParticipationsForTitle(titleId: string, userIds: string[]) {
  if (userIds.length === 0) return [];
  return db
    .select({
      eventId: movieWatchParticipants.eventId,
      userId: movieWatchParticipants.userId,
      watchedAt: movieWatchParticipants.watchedAt,
    })
    .from(movieWatchParticipants)
    .where(
      and(
        eq(movieWatchParticipants.titleId, titleId),
        inArray(movieWatchParticipants.userId, userIds),
      ),
    )
    .orderBy(asc(movieWatchParticipants.watchedAt), asc(movieWatchParticipants.id))
    .all();
}

/** Add a user to existing episode watch events. Already-present participants are skipped. */
export function addEpisodeParticipants(
  userId: string,
  events: { eventId: string; episodeId: string; watchedAt: Date }[],
): void {
  if (events.length === 0) return;
  db.transaction((tx) => {
    for (const e of events) {
      tx.insert(episodeWatchParticipants)
        .values({ eventId: e.eventId, userId, episodeId: e.episodeId, watchedAt: e.watchedAt })
        .onConflictDoNothing()
        .run();
    }
  });
}

/** Add a user to an existing movie watch event. */
export function addMovieParticipant(
  userId: string,
  event: { eventId: string; titleId: string; watchedAt: Date },
): void {
  db.insert(movieWatchParticipants)
    .values({ eventId: event.eventId, userId, titleId: event.titleId, watchedAt: event.watchedAt })
    .onConflictDoNothing()
    .run();
}
