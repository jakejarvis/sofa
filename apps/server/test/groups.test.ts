import { call } from "@orpc/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { auth } from "@sofa/auth/server";
import { userMovieWatches } from "@sofa/db/schema";
import { clearAllTables, eq, insertStatus, insertTitle, insertUser, testDb } from "@sofa/test/db";

import { implementedRouter } from "../src/orpc/router";

vi.mock("@sofa/auth/server", () => ({
  auth: {
    api: { getSession: vi.fn<() => void>() },
    handler: vi.fn<() => void>(),
  },
}));

const getSession = vi.mocked(auth.api.getSession);
const ctx = { context: { headers: new Headers() } };
const router = implementedRouter;

function as(userId: string) {
  getSession.mockResolvedValue({
    session: { id: `session-${userId}`, userId },
    user: { id: userId, role: "user", name: userId, email: `${userId}@example.com` },
  } as never);
}

function movieWatchers() {
  return testDb
    .select({ userId: userMovieWatches.userId })
    .from(userMovieWatches)
    .where(eq(userMovieWatches.titleId, "m1"))
    .all()
    .map((r) => r.userId)
    .sort();
}

beforeEach(() => {
  clearAllTables();
  insertUser("jan");
  insertUser("sigrun");
  insertUser("outsider");
  insertTitle({ id: "m1", tmdbId: 1, title: "Movie One" });
  getSession.mockReset();
});

async function setUpCouple() {
  as("jan");
  const group = await call(router.groups.create, { name: "Couch" }, ctx);
  const invite = await call(router.groups.createInvite, { groupId: group.id }, ctx);
  as("sigrun");
  await call(router.groups.acceptInvite, { token: invite.token }, ctx);
  return group.id;
}

describe("groups procedures", () => {
  test("auto-share only changes the caller's own setting", async () => {
    const groupId = await setUpCouple();
    as("jan");
    // A userId in the input is not part of the contract and is ignored.
    await call(
      router.groups.setAutoShare,
      { groupId, enabled: true, userId: "sigrun" } as { groupId: string; enabled: boolean },
      ctx,
    );
    const { group } = await call(router.groups.mine, undefined, ctx);
    expect(group?.members.map((m) => [m.id, m.autoShare])).toEqual([
      ["jan", true],
      ["sigrun", false],
    ]);

    as("outsider");
    await expect(
      call(router.groups.setAutoShare, { groupId, enabled: true }, ctx),
    ).rejects.toMatchObject({ data: { code: "GROUP_NOT_FOUND" } });
  });

  test("create, invite, preview and join", async () => {
    as("jan");
    expect(await call(router.groups.mine, undefined, ctx)).toEqual({ group: null });
    const group = await call(router.groups.create, { name: "  Couch  " }, ctx);
    expect(group.name).toBe("Couch");

    const invite = await call(router.groups.createInvite, { groupId: group.id }, ctx);
    expect(invite.token.length).toBeGreaterThan(20);
    const listed = await call(router.groups.invites, { groupId: group.id }, ctx);
    expect(listed.items).toEqual([expect.not.objectContaining({ token: expect.anything() })]);

    as("sigrun");
    const preview = await call(router.groups.previewInvite, { token: invite.token }, ctx);
    expect(preview).toMatchObject({ alreadyMember: false, group: { name: "Couch" } });
    const joined = await call(router.groups.acceptInvite, { token: invite.token }, ctx);
    expect(joined.members.map((m) => m.id)).toEqual(["jan", "sigrun"]);

    as("outsider");
    await expect(
      call(router.groups.acceptInvite, { token: invite.token }, ctx),
    ).rejects.toMatchObject({ code: "NOT_FOUND", data: { code: "GROUP_INVITE_INVALID" } });
  });

  test("non-members can't see or change a group", async () => {
    const groupId = await setUpCouple();
    as("outsider");
    await expect(call(router.groups.invites, { groupId }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
      data: { code: "GROUP_NOT_FOUND" },
    });
  });

  test("a watch on a shared title includes the followers by default", async () => {
    const groupId = await setUpCouple();
    as("jan");
    await call(router.groups.share, { groupId, titleId: "m1" }, ctx);
    const state = await call(router.groups.titleState, { id: "m1" }, ctx);
    expect(state.state?.defaultParticipantIds).toEqual(["jan", "sigrun"]);

    await call(router.tracking.watch, { scope: "movie", ids: ["m1"] }, ctx);
    expect(movieWatchers()).toEqual(["jan", "sigrun"]);

    const history = await call(router.tracking.history, { limit: 10 }, ctx);
    expect(history.items[0].participants.map((p) => p.id).sort()).toEqual(["jan", "sigrun"]);
  });

  test("explicit participants override the defaults", async () => {
    const groupId = await setUpCouple();
    as("jan");
    await call(router.groups.share, { groupId, titleId: "m1" }, ctx);
    await call(router.tracking.watch, { scope: "movie", ids: ["m1"], participantIds: [] }, ctx);
    expect(movieWatchers()).toEqual(["jan"]);
  });

  test("participants outside the group are rejected", async () => {
    await setUpCouple();
    as("jan");
    await expect(
      call(
        router.tracking.logWatch,
        {
          kind: "movie",
          id: "m1",
          watchedAt: new Date().toISOString(),
          participantIds: ["outsider"],
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", data: { code: "INVALID_PARTICIPANTS" } });
    expect(movieWatchers()).toEqual([]);
  });

  test("unwatch for everyone removes the shared watch", async () => {
    await setUpCouple();
    as("jan");
    await call(
      router.tracking.watch,
      { scope: "movie", ids: ["m1"], participantIds: ["sigrun"] },
      ctx,
    );
    await call(router.tracking.unwatch, { scope: "movie", ids: ["m1"], forEveryone: true }, ctx);
    expect(movieWatchers()).toEqual([]);
  });

  test("shareLibrary shares the library titles matching the filters", async () => {
    const groupId = await setUpCouple();
    insertTitle({ id: "m2", tmdbId: 2, title: "Movie Two" });
    insertStatus("jan", "m1", "watchlist");
    insertStatus("jan", "m2", "completed");
    as("jan");
    const result = await call(
      router.groups.shareLibrary,
      { groupId, share: true, filters: { statuses: ["in_watchlist"] } },
      ctx,
    );
    expect(result).toEqual({ matched: 1, changed: 1 });
    const shared = await call(router.groups.sharedTitles, { groupId }, ctx);
    expect(shared.items.map((i) => i.title.id)).toEqual(["m1"]);
  });
});
