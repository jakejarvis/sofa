import { createHash, randomBytes } from "node:crypto";

import { ORPCError } from "@orpc/server";

import { AppErrorCode } from "@sofa/api/errors";
import {
  addEpisodeParticipants,
  addMovieParticipant,
  consumeGroupInvite,
  deleteGroupMember,
  deleteSharedTitle,
  deleteSharedTitles,
  getActiveGroupInvites,
  getCoMemberIds,
  getEpisodeParticipationsForTitle,
  getFollowersByTitleIds,
  getGroupById,
  getGroupForUser,
  getGroupInviteByTokenHash,
  getGroupMembers,
  getMovieParticipationsForTitle,
  getSharedTitle,
  getSharedTitlesForGroup,
  insertGroup,
  insertGroupInvite,
  insertSharedTitle,
  insertSharedTitles,
  isGroupMember,
  revokeGroupInvite,
  setMemberAutoShare,
  setTitleFollower,
  updateGroupName,
} from "@sofa/db/queries/groups";
import { getFilteredLibrary, type LibraryFilters } from "@sofa/db/queries/library";
import { getTitleById } from "@sofa/db/queries/title";
import { getAllEpisodeIdsForTitle, getTitleStatus } from "@sofa/db/queries/tracking";

import { setTitleStatus } from "./tracking";

/** How long an invite link stays valid. */
export const GROUP_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function groupNotFound(): never {
  throw new ORPCError("NOT_FOUND", {
    message: "Group not found",
    data: { code: AppErrorCode.GROUP_NOT_FOUND },
  });
}

function memberNotFound(): never {
  throw new ORPCError("NOT_FOUND", {
    message: "Not a member of the group",
    data: { code: AppErrorCode.GROUP_MEMBER_NOT_FOUND },
  });
}

function titleNotFound(): never {
  throw new ORPCError("NOT_FOUND", {
    message: "Title not found",
    data: { code: AppErrorCode.TITLE_NOT_FOUND },
  });
}

function inviteInvalid(): never {
  throw new ORPCError("NOT_FOUND", {
    message: "Invite is invalid, expired or used",
    data: { code: AppErrorCode.GROUP_INVITE_INVALID },
  });
}

/** Members can do everything in their group (circle of trust); others get NOT_FOUND. */
function requireMember(groupId: string, userId: string) {
  const group = getGroupById(groupId);
  if (!group || !isGroupMember(groupId, userId)) groupNotFound();
  return group;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ─── Groups and members ─────────────────────────────────────────────

export interface GroupDetails {
  id: string;
  name: string;
  createdAt: Date;
  members: {
    id: string;
    name: string;
    image: string | null;
    joinedAt: Date;
    /** Whether titles this member adds to their library are shared automatically. */
    autoShare: boolean;
  }[];
}

function groupDetails(group: { id: string; name: string; createdAt: Date }): GroupDetails {
  return {
    id: group.id,
    name: group.name,
    createdAt: group.createdAt,
    members: getGroupMembers(group.id).map((m) => ({
      id: m.id,
      name: m.name,
      image: m.image ?? null,
      joinedAt: m.joinedAt,
      autoShare: m.autoShare,
    })),
  };
}

/** The user's group, or null. */
export function getMyGroup(userId: string): GroupDetails | null {
  const group = getGroupForUser(userId);
  return group ? groupDetails(group) : null;
}

function requireNoGroup(userId: string) {
  if (getGroupForUser(userId)) {
    throw new ORPCError("CONFLICT", {
      message: "Already in a group",
      data: { code: AppErrorCode.ALREADY_IN_GROUP },
    });
  }
}

export function createGroup(userId: string, name: string): GroupDetails {
  requireNoGroup(userId);
  return groupDetails(insertGroup(name, userId, new Date()));
}

export function renameGroup(userId: string, groupId: string, name: string): void {
  requireMember(groupId, userId);
  updateGroupName(groupId, name);
}

/** Leave a group. The last member leaving deletes it. History stays untouched. */
export function leaveGroup(userId: string, groupId: string): void {
  if (!deleteGroupMember(groupId, userId)) groupNotFound();
}

export function removeGroupMember(userId: string, groupId: string, memberId: string): void {
  requireMember(groupId, userId);
  if (!deleteGroupMember(groupId, memberId)) memberNotFound();
}

/** Share the titles you add to your library with the group automatically (or stop). */
export function setAutoShare(userId: string, groupId: string, enabled: boolean): void {
  if (!setMemberAutoShare(groupId, userId, enabled)) groupNotFound();
}

// ─── Invites ────────────────────────────────────────────────────────

/** Create a single-use invite. The token is only returned here; Sofa stores its hash. */
export function createGroupInvite(userId: string, groupId: string) {
  requireMember(groupId, userId);
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const invite = insertGroupInvite({
    groupId,
    tokenHash: hashToken(token),
    createdBy: userId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + GROUP_INVITE_TTL_MS),
  });
  return { id: invite.id, token, createdAt: invite.createdAt, expiresAt: invite.expiresAt };
}

export function listGroupInvites(userId: string, groupId: string) {
  requireMember(groupId, userId);
  return getActiveGroupInvites(groupId, new Date());
}

export function revokeInvite(userId: string, groupId: string, inviteId: string): void {
  requireMember(groupId, userId);
  if (!revokeGroupInvite(groupId, inviteId, new Date())) inviteInvalid();
}

function usableInvite(token: string) {
  const invite = getGroupInviteByTokenHash(hashToken(token));
  if (!invite || invite.usedAt || invite.revokedAt || invite.expiresAt <= new Date()) {
    inviteInvalid();
  }
  return invite;
}

/** What an invite leads to, shown before joining. */
export function previewGroupInvite(userId: string, token: string) {
  const invite = usableInvite(token);
  const group = getGroupById(invite.groupId);
  if (!group) inviteInvalid();
  return {
    group: groupDetails(group),
    expiresAt: invite.expiresAt,
    alreadyMember: isGroupMember(group.id, userId),
  };
}

/** Join through an invite. Joining a group you're already in is a no-op. */
export function acceptGroupInvite(userId: string, token: string): GroupDetails {
  const invite = usableInvite(token);
  if (!isGroupMember(invite.groupId, userId)) {
    requireNoGroup(userId);
    if (!consumeGroupInvite(invite.id, userId, new Date())) inviteInvalid();
  }
  const group = getGroupById(invite.groupId);
  if (!group) inviteInvalid();
  return groupDetails(group);
}

// ─── Sharing and following ──────────────────────────────────────────

export function shareTitle(userId: string, groupId: string, titleId: string): void {
  requireMember(groupId, userId);
  if (!getTitleById(titleId)) titleNotFound();
  insertSharedTitle(groupId, titleId, userId, new Date());
}

export function unshareTitle(userId: string, groupId: string, titleId: string): void {
  requireMember(groupId, userId);
  deleteSharedTitle(groupId, titleId);
}

/** Library filters without sorting and paging. */
export type LibraryFilterFields = Omit<
  LibraryFilters,
  "sortBy" | "sortDirection" | "page" | "limit"
>;

/**
 * Share (or stop sharing) every title in the user's library that matches
 * `filters`, the same filters as the library list.
 */
export function shareLibraryTitles(
  userId: string,
  groupId: string,
  filters: LibraryFilterFields,
  share: boolean,
): { matched: number; changed: number } {
  requireMember(groupId, userId);
  const { items } = getFilteredLibrary(userId, {
    ...filters,
    sortBy: "title",
    sortDirection: "asc",
    page: 1,
    // Everything: no library comes close to this.
    limit: 1_000_000,
  });
  const titleIds = items.map((item) => item.titleId);
  const changed = share
    ? insertSharedTitles(groupId, titleIds, userId, new Date())
    : deleteSharedTitles(groupId, titleIds);
  return { matched: titleIds.length, changed };
}

/** Follow or unfollow a shared title, for yourself or (circle of trust) another member. */
export function setFollowing(
  userId: string,
  groupId: string,
  titleId: string,
  memberId: string,
  follow: boolean,
): void {
  requireMember(groupId, userId);
  if (!isGroupMember(groupId, memberId)) memberNotFound();
  if (!getSharedTitle(groupId, titleId)) titleNotFound();
  setTitleFollower(groupId, titleId, memberId, follow);
}

// ─── Participants ───────────────────────────────────────────────────

/**
 * Who takes part in a watch the user logs on a title by default: the user,
 * plus the title's followers if it is shared with the user's group.
 */
export function getDefaultParticipantIds(userId: string, titleId: string): string[] {
  const group = getGroupForUser(userId);
  if (!group || !getSharedTitle(group.id, titleId)) return [userId];
  const followers = getFollowersByTitleIds(group.id, [titleId]).get(titleId) ?? [];
  return [...new Set([userId, ...followers])];
}

/**
 * The participants of a watch the user logs: `requested` if given (it must
 * only name the user and members of their groups), else the defaults.
 */
export function resolveWatchParticipants(
  userId: string,
  titleId: string | null,
  requested?: string[],
): string[] {
  if (!requested) return titleId ? getDefaultParticipantIds(userId, titleId) : [userId];
  const others = requested.filter((id) => id !== userId);
  if (others.length > 0) {
    const allowed = getCoMemberIds(userId);
    if (others.some((id) => !allowed.has(id))) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Participants must be members of your group",
        data: { code: AppErrorCode.INVALID_PARTICIPANTS },
      });
    }
  }
  return [...new Set([userId, ...others])];
}

// ─── Progress and catch-up ──────────────────────────────────────────

interface CatchUpPlan {
  /** Episodes (or 1 for a movie) the member has watched. */
  watched: number;
  /** Episodes (or 1 for a movie) the title has. */
  total: number;
  /** Episodes the other members watched that the member hasn't (movie: 0 or 1). */
  episodeEvents: { eventId: string; episodeId: string; watchedAt: Date }[];
  movieEvent: { eventId: string; titleId: string; watchedAt: Date } | null;
}

/**
 * Compare each member's watches of a title with the rest of the group's. For
 * every episode a member is missing, the earliest event of another member is
 * picked, so catching up never creates rewatches.
 */
function planCatchUp(
  title: { id: string; type: string },
  memberIds: string[],
): Map<string, CatchUpPlan> {
  const plans = new Map<string, CatchUpPlan>();

  if (title.type === "movie") {
    const rows = getMovieParticipationsForTitle(title.id, memberIds);
    for (const memberId of memberIds) {
      const mine = rows.some((r) => r.userId === memberId);
      const other = rows.find((r) => r.userId !== memberId);
      plans.set(memberId, {
        watched: mine ? 1 : 0,
        total: 1,
        episodeEvents: [],
        movieEvent:
          !mine && other
            ? { eventId: other.eventId, titleId: title.id, watchedAt: other.watchedAt }
            : null,
      });
    }
    return plans;
  }

  const total = getAllEpisodeIdsForTitle(title.id).length;
  const rows = getEpisodeParticipationsForTitle(title.id, memberIds);
  const watchedBy = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = watchedBy.get(r.userId) ?? new Set();
    set.add(r.episodeId);
    watchedBy.set(r.userId, set);
  }
  for (const memberId of memberIds) {
    const mine = watchedBy.get(memberId) ?? new Set<string>();
    const picked = new Map<string, { eventId: string; episodeId: string; watchedAt: Date }>();
    for (const r of rows) {
      if (r.userId === memberId || mine.has(r.episodeId) || picked.has(r.episodeId)) continue;
      picked.set(r.episodeId, {
        eventId: r.eventId,
        episodeId: r.episodeId,
        watchedAt: r.watchedAt,
      });
    }
    plans.set(memberId, {
      watched: mine.size,
      total,
      episodeEvents: [...picked.values()],
      movieEvent: null,
    });
  }
  return plans;
}

function catchUpCount(plan: CatchUpPlan | undefined): number {
  if (!plan) return 0;
  return plan.movieEvent ? 1 : plan.episodeEvents.length;
}

/**
 * For each of the titles that is shared with the user's group: the other
 * members who follow it. Titles that aren't shared are absent.
 */
export function getSharedWithByTitleIds(
  userId: string,
  titleIds: string[],
): Map<string, { id: string; name: string; image: string | null }[]> {
  const result = new Map<string, { id: string; name: string; image: string | null }[]>();
  if (titleIds.length === 0) return result;
  const group = getGroupForUser(userId);
  if (!group) return result;

  const shared = new Set(
    getSharedTitlesForGroup(group.id)
      .map((t) => t.titleId)
      .filter((id) => titleIds.includes(id)),
  );
  if (shared.size === 0) return result;
  const followers = getFollowersByTitleIds(group.id, [...shared]);
  const people = new Map(
    getGroupMembers(group.id).map((m) => [
      m.id,
      { id: m.id, name: m.name, image: m.image ?? null },
    ]),
  );
  for (const titleId of shared) {
    result.set(
      titleId,
      (followers.get(titleId) ?? [])
        .filter((id) => id !== userId)
        .flatMap((id) => {
          const person = people.get(id);
          return person ? [person] : [];
        }),
    );
  }
  return result;
}

/** A title as seen by the group: sharing, followers, and each member's progress. */
export function getTitleGroupState(userId: string, titleId: string) {
  const group = getGroupForUser(userId);
  if (!group) return null;
  const title = getTitleById(titleId);
  if (!title) titleNotFound();

  const members = getGroupMembers(group.id);
  const shared = getSharedTitle(group.id, titleId);
  const followers = new Set(
    shared ? (getFollowersByTitleIds(group.id, [titleId]).get(titleId) ?? []) : [],
  );
  const plans = planCatchUp(
    title,
    members.map((m) => m.id),
  );

  return {
    groupId: group.id,
    groupName: group.name,
    shared: !!shared,
    sharedBy: shared?.sharedBy ?? null,
    sharedAt: shared?.sharedAt ?? null,
    defaultParticipantIds: shared ? [...new Set([userId, ...followers])] : [userId],
    members: members.map((m) => {
      const plan = plans.get(m.id);
      return {
        id: m.id,
        name: m.name,
        image: m.image ?? null,
        following: followers.has(m.id),
        watched: plan?.watched ?? 0,
        total: plan?.total ?? 0,
        catchUpCount: catchUpCount(plan),
      };
    }),
  };
}

/** Shared titles of a group, with the user's and the group's progress on each. */
export function listSharedTitles(userId: string, groupId: string) {
  requireMember(groupId, userId);
  const memberIds = getGroupMembers(groupId).map((m) => m.id);
  const rows = getSharedTitlesForGroup(groupId);
  const followers = getFollowersByTitleIds(
    groupId,
    rows.map((r) => r.titleId),
  );

  return rows.map((row) => {
    const plans = planCatchUp({ id: row.titleId, type: row.type }, memberIds);
    const mine = plans.get(userId);
    const groupWatched = Math.max(0, ...[...plans.values()].map((p) => p.watched));
    return {
      title: {
        id: row.titleId,
        tmdbId: row.tmdbId,
        title: row.title,
        type: row.type,
        posterPath: row.posterPath,
        posterThumbHash: row.posterThumbHash,
      },
      sharedBy: row.sharedBy,
      sharedAt: row.sharedAt,
      followerIds: followers.get(row.titleId) ?? [],
      myStatus: getTitleStatus(userId, row.titleId)?.status ?? null,
      myWatched: mine?.watched ?? 0,
      groupWatched,
      total: mine?.total ?? 0,
      catchUpCount: catchUpCount(mine),
    };
  });
}

/**
 * Add `memberId` to the group's earlier watches of a title they haven't
 * watched yet, and update their status. Returns how many items were added.
 */
export function catchUp(userId: string, groupId: string, titleId: string, memberId: string) {
  requireMember(groupId, userId);
  if (!isGroupMember(groupId, memberId)) memberNotFound();
  const title = getTitleById(titleId);
  if (!title) titleNotFound();

  const memberIds = getGroupMembers(groupId).map((m) => m.id);
  const plan = planCatchUp(title, memberIds).get(memberId);
  if (!plan) return { added: 0 };

  if (plan.movieEvent) {
    addMovieParticipant(memberId, plan.movieEvent);
    const existing = getTitleStatus(memberId, titleId);
    if (existing?.status !== "completed") {
      setTitleStatus(memberId, titleId, "completed", "manual", undefined, userId);
    }
    return { added: 1 };
  }

  if (plan.episodeEvents.length === 0) return { added: 0 };
  addEpisodeParticipants(memberId, plan.episodeEvents);
  const existing = getTitleStatus(memberId, titleId);
  if (!existing || existing.status === "watchlist") {
    setTitleStatus(memberId, titleId, "in_progress", "manual", undefined, userId);
  }
  return { added: plan.episodeEvents.length };
}

export type SharedTitleChoice = "caught_up" | "watchlist" | "not_interested";

/**
 * Apply the join review: per shared title, catch the member up with the
 * group, put it on their watchlist, or stop following it.
 */
export function reviewSharedTitles(
  userId: string,
  groupId: string,
  memberId: string,
  items: { titleId: string; choice: SharedTitleChoice }[],
): void {
  requireMember(groupId, userId);
  if (!isGroupMember(groupId, memberId)) memberNotFound();

  for (const { titleId, choice } of items) {
    if (!getSharedTitle(groupId, titleId)) titleNotFound();
    if (choice === "not_interested") {
      setTitleFollower(groupId, titleId, memberId, false);
      continue;
    }
    setTitleFollower(groupId, titleId, memberId, true);
    if (choice === "caught_up") {
      catchUp(userId, groupId, titleId, memberId);
    }
    if (!getTitleStatus(memberId, titleId)) {
      setTitleStatus(memberId, titleId, "watchlist", "manual", undefined, userId);
    }
  }
}
