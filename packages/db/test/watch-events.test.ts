import { beforeEach, describe, expect, test } from "vitest";

import { clearAllTables, insertTitle, insertTvShow, insertUser, testDb } from "@sofa/test/db";

import { db } from "../src/client";
import { insertEpisodeWatchEventTx, insertMovieWatchEventTx } from "../src/queries/tracking";
import { episodeWatchEvents, movieWatchEvents, movieWatchParticipants } from "../src/schema";

beforeEach(() => {
  clearAllTables();
  insertUser("u1");
});

const input = (participantIds: string[]) => ({
  watchedAt: new Date(),
  source: "manual" as const,
  actorUserId: "u1",
  participantIds,
});

describe("watch events", () => {
  test("a movie watch event needs a participant", () => {
    const titleId = insertTitle();
    expect(() => db.transaction((tx) => insertMovieWatchEventTx(tx, titleId, input([])))).toThrow(
      "A watch event needs at least one participant",
    );
    expect(testDb.select().from(movieWatchEvents).all()).toEqual([]);
  });

  test("an episode watch event needs a participant", () => {
    const { episodeIds } = insertTvShow();
    expect(() =>
      db.transaction((tx) => insertEpisodeWatchEventTx(tx, episodeIds[0], input([]))),
    ).toThrow("A watch event needs at least one participant");
    expect(testDb.select().from(episodeWatchEvents).all()).toEqual([]);
  });

  test("duplicate participants are recorded once", () => {
    const titleId = insertTitle();
    const eventId = db.transaction((tx) =>
      insertMovieWatchEventTx(tx, titleId, input(["u1", "u1"])),
    );
    const rows = testDb
      .select({ eventId: movieWatchParticipants.eventId, userId: movieWatchParticipants.userId })
      .from(movieWatchParticipants)
      .all();
    expect(rows).toEqual([{ eventId, userId: "u1" }]);
  });
});
