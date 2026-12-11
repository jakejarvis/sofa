import { beforeEach, describe, expect, test } from "vitest";

import {
  groupInvites,
  groupMembers,
  groupTitleFollowers,
  groups,
  userEpisodeWatches,
  userMovieWatches,
  userTitleStatus,
} from "@sofa/db/schema";
import {
  and,
  clearAllTables,
  eq,
  insertEpisodeWatch,
  insertMovieWatch,
  insertStatus,
  insertTitle,
  insertTvShow,
  insertUser,
  testDb,
} from "@sofa/test/db";

import {
  acceptGroupInvite,
  catchUp,
  createGroup,
  createGroupInvite,
  getDefaultParticipantIds,
  getMyGroup,
  getSharedWithByTitleIds,
  getTitleGroupState,
  leaveGroup,
  listGroupInvites,
  listSharedTitles,
  previewGroupInvite,
  removeGroupMember,
  renameGroup,
  resolveWatchParticipants,
  reviewSharedTitles,
  revokeInvite,
  setAutoShare,
  setFollowing,
  shareLibraryTitles,
  shareTitle,
  unshareTitle,
} from "../src/groups";
import { getFilteredLibraryFeed } from "../src/library";
import {
  deleteWatch,
  listWatchHistory,
  logEpisodeWatch,
  logEpisodeWatchBatch,
  logMovieWatch,
  quickAddTitle,
  removeTitleStatus,
  setTitleStatus,
  unwatchEpisode,
  unwatchMovie,
} from "../src/tracking";

const SHOW = "tv-1";
const EP = (s: number, e: number) => `${SHOW}-s${s}e${e}`;

function appErrorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return (err as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}

/** Jan creates a group and Sigrun joins it through an invite. */
function coupleGroup() {
  const group = createGroup("jan", "Couch");
  const { token } = createGroupInvite("jan", group.id);
  acceptGroupInvite("sigrun", token);
  return group.id;
}

function watchedEpisodes(userId: string) {
  return testDb
    .select({ episodeId: userEpisodeWatches.episodeId, eventId: userEpisodeWatches.eventId })
    .from(userEpisodeWatches)
    .where(eq(userEpisodeWatches.userId, userId))
    .all();
}

function statusOf(userId: string, titleId: string) {
  return testDb
    .select()
    .from(userTitleStatus)
    .where(and(eq(userTitleStatus.userId, userId), eq(userTitleStatus.titleId, titleId)))
    .get();
}

beforeEach(() => {
  clearAllTables();
  insertUser("jan");
  insertUser("sigrun");
  insertUser("outsider");
  insertTvShow(SHOW, 100, 2, 3);
  insertTitle({ id: "m1", tmdbId: 1, title: "Movie One" });
});

describe("groups and members", () => {
  test("creating a group makes the creator its only member", () => {
    const group = createGroup("jan", "Couch");
    expect(group.name).toBe("Couch");
    expect(group.members.map((m) => m.id)).toEqual(["jan"]);
    expect(getMyGroup("jan")?.id).toBe(group.id);
    expect(getMyGroup("sigrun")).toBeNull();
  });

  test("a user can only be in one group", () => {
    createGroup("jan", "Couch");
    expect(appErrorCode(() => createGroup("jan", "Second"))).toBe("ALREADY_IN_GROUP");
  });

  test("only members can manage a group", () => {
    const groupId = coupleGroup();
    expect(appErrorCode(() => renameGroup("outsider", groupId, "Mine"))).toBe("GROUP_NOT_FOUND");
    renameGroup("sigrun", groupId, "Sofa");
    expect(getMyGroup("jan")?.name).toBe("Sofa");
  });

  test("leaving drops followed titles; the last member leaving deletes the group", () => {
    const groupId = coupleGroup();
    shareTitle("jan", groupId, SHOW);

    leaveGroup("sigrun", groupId);
    expect(getMyGroup("sigrun")).toBeNull();
    expect(
      testDb
        .select()
        .from(groupTitleFollowers)
        .where(eq(groupTitleFollowers.userId, "sigrun"))
        .all(),
    ).toHaveLength(0);

    leaveGroup("jan", groupId);
    expect(testDb.select().from(groups).all()).toHaveLength(0);
  });

  test("any member can remove another member", () => {
    const groupId = coupleGroup();
    removeGroupMember("sigrun", groupId, "jan");
    expect(getMyGroup("jan")).toBeNull();
    expect(appErrorCode(() => removeGroupMember("sigrun", groupId, "outsider"))).toBe(
      "GROUP_MEMBER_NOT_FOUND",
    );
  });

  test("deleting an account removes the membership, and an empty group", () => {
    const group = createGroup("jan", "Couch");
    testDb.delete(groupMembers).where(eq(groupMembers.userId, "jan")).run();
    expect(testDb.select().from(groups).where(eq(groups.id, group.id)).all()).toHaveLength(0);
  });
});

describe("invites", () => {
  test("stores only a hash of the token", () => {
    const group = createGroup("jan", "Couch");
    const { token } = createGroupInvite("jan", group.id);
    const row = testDb.select().from(groupInvites).get()!;
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("preview shows the group without joining", () => {
    const group = createGroup("jan", "Couch");
    const { token } = createGroupInvite("jan", group.id);
    const preview = previewGroupInvite("sigrun", token);
    expect(preview.group.name).toBe("Couch");
    expect(preview.alreadyMember).toBe(false);
    expect(getMyGroup("sigrun")).toBeNull();
  });

  test("an invite can be used once", () => {
    const group = createGroup("jan", "Couch");
    const { token } = createGroupInvite("jan", group.id);
    acceptGroupInvite("sigrun", token);
    expect(getMyGroup("sigrun")?.id).toBe(group.id);
    expect(appErrorCode(() => acceptGroupInvite("outsider", token))).toBe("GROUP_INVITE_INVALID");
    expect(listGroupInvites("jan", group.id)).toHaveLength(0);
  });

  test("accepting again as a member is a no-op that keeps the invite", () => {
    const group = createGroup("jan", "Couch");
    const { token } = createGroupInvite("jan", group.id);
    acceptGroupInvite("jan", token);
    expect(listGroupInvites("jan", group.id)).toHaveLength(1);
  });

  test("revoked and expired invites are rejected", () => {
    const group = createGroup("jan", "Couch");
    const revoked = createGroupInvite("jan", group.id);
    revokeInvite("jan", group.id, revoked.id);
    expect(appErrorCode(() => acceptGroupInvite("sigrun", revoked.token))).toBe(
      "GROUP_INVITE_INVALID",
    );

    const expired = createGroupInvite("jan", group.id);
    testDb
      .update(groupInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(groupInvites.id, expired.id))
      .run();
    expect(appErrorCode(() => previewGroupInvite("sigrun", expired.token))).toBe(
      "GROUP_INVITE_INVALID",
    );
  });

  test("users in another group can't join without leaving it", () => {
    const group = createGroup("jan", "Couch");
    createGroup("sigrun", "Other");
    const { token } = createGroupInvite("jan", group.id);
    expect(appErrorCode(() => acceptGroupInvite("sigrun", token))).toBe("ALREADY_IN_GROUP");
    // The invite was not used up.
    expect(listGroupInvites("jan", group.id)).toHaveLength(1);
  });
});

describe("sharing and participants", () => {
  test("sharing makes every member a follower; unsharing drops them", () => {
    const groupId = coupleGroup();
    shareTitle("sigrun", groupId, SHOW);
    expect(getDefaultParticipantIds("jan", SHOW)).toEqual(["jan", "sigrun"]);

    unshareTitle("jan", groupId, SHOW);
    expect(getDefaultParticipantIds("jan", SHOW)).toEqual(["jan"]);
    expect(testDb.select().from(groupTitleFollowers).all()).toHaveLength(0);
  });

  test("members who don't follow are not default participants, but the actor always is", () => {
    const groupId = coupleGroup();
    shareTitle("jan", groupId, SHOW);
    setFollowing("jan", groupId, SHOW, "sigrun", false);
    expect(getDefaultParticipantIds("jan", SHOW)).toEqual(["jan"]);

    setFollowing("jan", groupId, SHOW, "jan", false);
    expect(getDefaultParticipantIds("jan", SHOW)).toEqual(["jan"]);
    expect(getDefaultParticipantIds("sigrun", SHOW)).toEqual(["sigrun"]);
  });

  test("participants must be group members", () => {
    coupleGroup();
    expect(resolveWatchParticipants("jan", SHOW, ["sigrun"])).toEqual(["jan", "sigrun"]);
    expect(resolveWatchParticipants("jan", SHOW, [])).toEqual(["jan"]);
    expect(appErrorCode(() => resolveWatchParticipants("jan", SHOW, ["outsider"]))).toBe(
      "INVALID_PARTICIPANTS",
    );
  });

  test("a watch with participants is one event for both, and updates both statuses", () => {
    coupleGroup();
    logEpisodeWatch("jan", EP(1, 1), "manual", undefined, { participantIds: ["sigrun"] });

    const jan = watchedEpisodes("jan");
    const sigrun = watchedEpisodes("sigrun");
    expect(jan).toHaveLength(1);
    expect(sigrun).toHaveLength(1);
    expect(jan[0].eventId).toBe(sigrun[0].eventId);

    expect(statusOf("jan", SHOW)).toMatchObject({ status: "in_progress", updatedByUserId: null });
    expect(statusOf("sigrun", SHOW)).toMatchObject({
      status: "in_progress",
      addedByUserId: "jan",
      updatedByUserId: "jan",
    });
  });

  test("bulk marking only adds participants who haven't watched an episode", () => {
    coupleGroup();
    insertEpisodeWatch("sigrun", EP(1, 1));
    logEpisodeWatchBatch("jan", [EP(1, 1), EP(1, 2)], "manual", undefined, {
      participantIds: ["sigrun"],
    });

    expect(
      watchedEpisodes("jan")
        .map((w) => w.episodeId)
        .sort(),
    ).toEqual([EP(1, 1), EP(1, 2)]);
    // Sigrun's own S1E1 stays her only watch of it: no fake rewatch.
    expect(watchedEpisodes("sigrun").filter((w) => w.episodeId === EP(1, 1))).toHaveLength(1);
    expect(watchedEpisodes("sigrun")).toHaveLength(2);
  });

  test("history lists everyone who watched together", () => {
    coupleGroup();
    logMovieWatch("jan", "m1", "manual", undefined, { participantIds: ["sigrun"] });
    const [entry] = listWatchHistory("sigrun", { limit: 10 }).items;
    expect(entry.actorUserId).toBe("jan");
    expect(entry.participants.map((p) => p.id).sort()).toEqual(["jan", "sigrun"]);
  });
});

describe("auto-sharing new titles", () => {
  function sharedTitleIds(groupId: string) {
    return listSharedTitles("jan", groupId).map((t) => t.title.id);
  }

  test("is off by default and only changes the caller's own setting", () => {
    const groupId = coupleGroup();
    expect(getMyGroup("jan")?.members.map((m) => m.autoShare)).toEqual([false, false]);

    setAutoShare("jan", groupId, true);
    const members = getMyGroup("sigrun")?.members ?? [];
    expect(members.find((m) => m.id === "jan")?.autoShare).toBe(true);
    expect(members.find((m) => m.id === "sigrun")?.autoShare).toBe(false);
  });

  test("outsiders can't change it", () => {
    const groupId = coupleGroup();
    expect(appErrorCode(() => setAutoShare("outsider", groupId, true))).toBe("GROUP_NOT_FOUND");
  });

  test("titles the user adds are shared and followed by every member", () => {
    const groupId = coupleGroup();
    setAutoShare("jan", groupId, true);

    quickAddTitle("jan", SHOW);
    expect(sharedTitleIds(groupId)).toEqual([SHOW]);
    expect(getDefaultParticipantIds("jan", SHOW)).toEqual(["jan", "sigrun"]);

    // Adding by watching counts too.
    logMovieWatch("jan", "m1");
    expect(sharedTitleIds(groupId).toSorted()).toEqual([SHOW, "m1"].toSorted());
  });

  test("titles already in the library, imports and other members' changes are not shared", () => {
    const groupId = coupleGroup();
    insertStatus("jan", SHOW, "watchlist");
    setAutoShare("jan", groupId, true);

    setTitleStatus("jan", SHOW, "in_progress");
    setTitleStatus("jan", "m1", "completed", "import");
    expect(sharedTitleIds(groupId)).toEqual([]);

    // Sigrun puts a title on Jan's list: Jan didn't add it.
    removeTitleStatus("jan", "m1");
    setTitleStatus("jan", "m1", "watchlist", "manual", undefined, "sigrun");
    expect(sharedTitleIds(groupId)).toEqual([]);
  });

  test("nothing is shared once it's turned off", () => {
    const groupId = coupleGroup();
    setAutoShare("jan", groupId, true);
    setAutoShare("jan", groupId, false);
    quickAddTitle("jan", SHOW);
    expect(sharedTitleIds(groupId)).toEqual([]);
  });
});

describe("removing shared watches", () => {
  beforeEach(() => {
    coupleGroup();
  });

  test("unwatching for me keeps the other participant's watch", () => {
    logEpisodeWatch("jan", EP(1, 1), "manual", undefined, { participantIds: ["sigrun"] });
    unwatchEpisode("jan", EP(1, 1));
    expect(watchedEpisodes("jan")).toHaveLength(0);
    expect(watchedEpisodes("sigrun")).toHaveLength(1);
  });

  test("unwatching for everyone deletes the event and downgrades everyone's status", () => {
    logEpisodeWatch("jan", EP(1, 1), "manual", undefined, { participantIds: ["sigrun"] });
    unwatchEpisode("jan", EP(1, 1), { forEveryone: true });
    expect(watchedEpisodes("sigrun")).toHaveLength(0);
    expect(statusOf("sigrun", SHOW)?.status).toBe("watchlist");
  });

  test("for everyone only touches events the user took part in", () => {
    insertEpisodeWatch("sigrun", EP(1, 1));
    logEpisodeWatch("jan", EP(1, 1));
    unwatchEpisode("jan", EP(1, 1), { forEveryone: true });
    expect(watchedEpisodes("sigrun")).toHaveLength(1);
  });

  test("movie: for everyone resets a participant without other watches", () => {
    logMovieWatch("jan", "m1", "manual", undefined, { participantIds: ["sigrun"] });
    unwatchMovie("jan", "m1", { forEveryone: true });
    expect(testDb.select().from(userMovieWatches).all()).toHaveLength(0);
    expect(statusOf("sigrun", "m1")?.status).toBe("watchlist");
  });

  test("deleteWatch for everyone deletes the event behind a history entry", () => {
    logMovieWatch("jan", "m1", "manual", undefined, { participantIds: ["sigrun"] });
    const [entry] = listWatchHistory("sigrun", { limit: 10 }).items;
    expect(deleteWatch("outsider", "movie", entry.watchId, { forEveryone: true })).toBe(false);
    expect(deleteWatch("sigrun", "movie", entry.watchId, { forEveryone: true })).toBe(true);
    expect(testDb.select().from(userMovieWatches).all()).toHaveLength(0);
  });
});

describe("catch-up and review", () => {
  test("adds the member to the earliest event per missing episode", () => {
    const groupId = coupleGroup();
    shareTitle("jan", groupId, SHOW);
    insertEpisodeWatch("jan", EP(1, 1), new Date("2026-01-01"));
    insertEpisodeWatch("jan", EP(1, 1), new Date("2026-02-01")); // rewatch
    insertEpisodeWatch("jan", EP(1, 2), new Date("2026-01-02"));
    insertEpisodeWatch("sigrun", EP(1, 2), new Date("2026-01-03"));

    const state = getTitleGroupState("sigrun", SHOW)!;
    expect(state.members.find((m) => m.id === "sigrun")).toMatchObject({
      watched: 1,
      total: 6,
      catchUpCount: 1,
    });

    expect(catchUp("jan", groupId, SHOW, "sigrun")).toEqual({ added: 1 });
    const sigrun = watchedEpisodes("sigrun");
    expect(sigrun).toHaveLength(2);
    const janFirst = testDb
      .select({ eventId: userEpisodeWatches.eventId, watchedAt: userEpisodeWatches.watchedAt })
      .from(userEpisodeWatches)
      .where(and(eq(userEpisodeWatches.userId, "jan"), eq(userEpisodeWatches.episodeId, EP(1, 1))))
      .all()
      .sort((a, b) => a.watchedAt.getTime() - b.watchedAt.getTime())[0];
    expect(sigrun.find((w) => w.episodeId === EP(1, 1))?.eventId).toBe(janFirst.eventId);
    expect(statusOf("sigrun", SHOW)?.status).toBe("in_progress");

    // Nothing left to catch up.
    expect(catchUp("jan", groupId, SHOW, "sigrun")).toEqual({ added: 0 });
  });

  test("movies: catching up marks the movie completed", () => {
    const groupId = coupleGroup();
    insertMovieWatch("jan", "m1");
    expect(catchUp("sigrun", groupId, "m1", "sigrun")).toEqual({ added: 1 });
    expect(statusOf("sigrun", "m1")?.status).toBe("completed");
  });

  test("review applies a choice per shared title", () => {
    const groupId = coupleGroup();
    insertTvShow("tv-2", 200, 1, 2);
    insertTvShow("tv-3", 300, 1, 2);
    for (const titleId of [SHOW, "tv-2", "tv-3"]) shareTitle("jan", groupId, titleId);
    insertEpisodeWatch("jan", EP(1, 1));

    reviewSharedTitles("sigrun", groupId, "sigrun", [
      { titleId: SHOW, choice: "caught_up" },
      { titleId: "tv-2", choice: "watchlist" },
      { titleId: "tv-3", choice: "not_interested" },
    ]);

    expect(watchedEpisodes("sigrun").map((w) => w.episodeId)).toEqual([EP(1, 1)]);
    expect(statusOf("sigrun", SHOW)?.status).toBe("in_progress");
    expect(statusOf("sigrun", "tv-2")).toMatchObject({ status: "watchlist" });
    expect(statusOf("sigrun", "tv-3")).toBeUndefined();
    expect(getDefaultParticipantIds("jan", "tv-3")).toEqual(["jan"]);
    expect(getDefaultParticipantIds("jan", "tv-2")).toEqual(["jan", "sigrun"]);
  });

  test("shared titles list both the user's and the group's progress", () => {
    const groupId = coupleGroup();
    shareTitle("jan", groupId, SHOW);
    insertStatus("jan", SHOW, "in_progress");
    insertEpisodeWatch("jan", EP(1, 1));
    insertEpisodeWatch("jan", EP(1, 2));

    const [item] = listSharedTitles("sigrun", groupId);
    expect(item).toMatchObject({
      title: { id: SHOW, type: "tv" },
      sharedBy: "jan",
      myStatus: null,
      myWatched: 0,
      groupWatched: 2,
      total: 6,
      catchUpCount: 2,
    });
    expect(item.followerIds.sort()).toEqual(["jan", "sigrun"]);
  });

  test("title state is null without a group", () => {
    expect(getTitleGroupState("outsider", SHOW)).toBeNull();
  });
});

describe("library", () => {
  test("sharedWith lists the other followers of shared titles only", () => {
    const groupId = coupleGroup();
    shareTitle("jan", groupId, SHOW);

    const forJan = getSharedWithByTitleIds("jan", [SHOW, "m1"]);
    expect(forJan.get(SHOW)?.map((p) => p.id)).toEqual(["sigrun"]);
    expect(forJan.has("m1")).toBe(false);

    setFollowing("jan", groupId, SHOW, "sigrun", false);
    expect(getSharedWithByTitleIds("jan", [SHOW]).get(SHOW)).toEqual([]);
    expect(getSharedWithByTitleIds("outsider", [SHOW]).size).toBe(0);
  });

  test("the shared filter keeps only titles shared with the user's group", () => {
    const groupId = coupleGroup();
    insertStatus("jan", SHOW, "watchlist");
    insertStatus("jan", "m1", "watchlist");
    shareTitle("sigrun", groupId, SHOW);

    const base = { sortBy: "title", sortDirection: "asc" as const, page: 1, limit: 20 };
    const ids = (shared?: boolean) =>
      getFilteredLibraryFeed("jan", { ...base, shared }).items.map((i) => i.titleId);
    expect(ids().sort()).toEqual(["m1", SHOW].sort());
    expect(ids(true)).toEqual([SHOW]);
  });
});

describe("sharing the library in bulk", () => {
  test("shares every title matching the filters, and unshares them again", () => {
    const groupId = coupleGroup();
    insertTvShow("tv-2", 200, 1, 2);
    insertStatus("jan", SHOW, "watchlist");
    insertStatus("jan", "tv-2", "in_progress");
    insertStatus("jan", "m1", "watchlist");
    shareTitle("jan", groupId, SHOW);

    expect(shareLibraryTitles("jan", groupId, { type: "tv" }, true)).toEqual({
      matched: 2,
      changed: 1,
    });
    expect(getDefaultParticipantIds("jan", "tv-2")).toEqual(["jan", "sigrun"]);
    expect(getDefaultParticipantIds("jan", "m1")).toEqual(["jan"]);

    // Titles only in Sigrun's library aren't touched by Jan's bulk action.
    insertTvShow("tv-3", 300, 1, 1);
    insertStatus("sigrun", "tv-3", "watchlist");
    expect(shareLibraryTitles("jan", groupId, {}, true)).toEqual({ matched: 3, changed: 1 });
    expect(getDefaultParticipantIds("sigrun", "tv-3")).toEqual(["sigrun"]);

    expect(shareLibraryTitles("sigrun", groupId, { type: "tv" }, false)).toEqual({
      matched: 1,
      changed: 0,
    });
    expect(shareLibraryTitles("jan", groupId, { type: "tv" }, false)).toEqual({
      matched: 2,
      changed: 2,
    });
    expect(
      testDb
        .select()
        .from(groupTitleFollowers)
        .all()
        .map((f) => f.titleId),
    ).toEqual(["m1", "m1"]);
  });

  test("requires membership", () => {
    const groupId = coupleGroup();
    expect(appErrorCode(() => shareLibraryTitles("outsider", groupId, {}, true))).toBe(
      "GROUP_NOT_FOUND",
    );
  });
});
