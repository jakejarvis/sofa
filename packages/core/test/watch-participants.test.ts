import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";

import {
  episodeWatchEvents,
  episodeWatchParticipants,
  episodes,
  movieWatchEvents,
  movieWatchParticipants,
  user,
  userEpisodeWatches,
  userMovieWatches,
} from "@sofa/db/schema";
import { clearAllTables, insertTitle, insertTvShow, insertUser, testDb } from "@sofa/test/db";

import { deleteWatch, unwatchEpisode, unwatchMovie } from "../src/tracking";

// One watch event shared by several users, read through the
// `userEpisodeWatches` / `userMovieWatches` views that keep the shape of the
// former per-user tables.

function firstEpisodeId(): string {
  return testDb.select({ id: episodes.id }).from(episodes).limit(1).get()!.id;
}

function sharedWatch(episodeId: string, userIds: string[]) {
  const watchedAt = new Date("2026-01-01T20:00:00Z");
  const event = testDb
    .insert(episodeWatchEvents)
    .values({
      episodeId,
      watchedAt,
      source: "plex",
      actorUserId: userIds[0],
    })
    .returning({ id: episodeWatchEvents.id })
    .get();
  for (const userId of userIds) {
    testDb
      .insert(episodeWatchParticipants)
      .values({ eventId: event.id, userId, episodeId, watchedAt })
      .run();
  }
  return event.id;
}

function viewRows(userId: string) {
  return testDb
    .select()
    .from(userEpisodeWatches)
    .where(eq(userEpisodeWatches.userId, userId))
    .all();
}

function eventCount() {
  return testDb.select().from(episodeWatchEvents).all().length;
}

function sharedMovieWatch(titleId: string, userIds: string[]) {
  const watchedAt = new Date("2026-01-01T20:00:00Z");
  const event = testDb
    .insert(movieWatchEvents)
    .values({ titleId, watchedAt, source: "jellyfin", actorUserId: userIds[0] })
    .returning({ id: movieWatchEvents.id })
    .get();
  for (const userId of userIds) {
    testDb
      .insert(movieWatchParticipants)
      .values({ eventId: event.id, userId, titleId, watchedAt })
      .run();
  }
  return event.id;
}

function movieViewRows(userId: string) {
  return testDb.select().from(userMovieWatches).where(eq(userMovieWatches.userId, userId)).all();
}

beforeEach(() => {
  clearAllTables();
  insertUser("jan");
  insertUser("sigrun");
  insertTvShow("tv-1", 100, 1, 3);
  insertTitle({ id: "m1", tmdbId: 1, title: "Movie One" });
});

describe("movie watch events with participants", () => {
  test("a shared event shows up for every participant", () => {
    const eventId = sharedMovieWatch("m1", ["jan", "sigrun"]);

    for (const userId of ["jan", "sigrun"]) {
      const rows = movieViewRows(userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        eventId,
        titleId: "m1",
        source: "jellyfin",
        actorUserId: "jan",
      });
    }
  });

  test("unwatching removes only that user; the last one removes the event", () => {
    sharedMovieWatch("m1", ["jan", "sigrun"]);

    unwatchMovie("sigrun", "m1");
    expect(movieViewRows("sigrun")).toHaveLength(0);
    expect(movieViewRows("jan")).toHaveLength(1);

    unwatchMovie("jan", "m1");
    expect(testDb.select().from(movieWatchEvents).all()).toHaveLength(0);
  });

  test("deleteWatch removes one participant by watch id", () => {
    sharedMovieWatch("m1", ["jan", "sigrun"]);
    const sigrunWatchId = movieViewRows("sigrun")[0].id;

    expect(deleteWatch("jan", "movie", sigrunWatchId)).toBe(false);
    expect(deleteWatch("sigrun", "movie", sigrunWatchId)).toBe(true);
    expect(movieViewRows("jan")).toHaveLength(1);
  });
});

describe("episode watch events with participants", () => {
  test("a shared event shows up for every participant with the same data", () => {
    const episodeId = firstEpisodeId();
    const eventId = sharedWatch(episodeId, ["jan", "sigrun"]);

    const jan = viewRows("jan");
    const sigrun = viewRows("sigrun");
    expect(jan).toHaveLength(1);
    expect(sigrun).toHaveLength(1);
    for (const row of [jan[0], sigrun[0]]) {
      expect(row.eventId).toBe(eventId);
      expect(row.episodeId).toBe(episodeId);
      expect(row.source).toBe("plex");
      expect(row.actorUserId).toBe("jan");
      expect(row.watchedAt).toEqual(new Date("2026-01-01T20:00:00Z"));
    }
    // Participant ids differ, so per-user history entries stay addressable.
    expect(jan[0].id).not.toBe(sigrun[0].id);
  });

  test("unwatching removes only that user; the event stays for the other", () => {
    const episodeId = firstEpisodeId();
    sharedWatch(episodeId, ["jan", "sigrun"]);

    unwatchEpisode("sigrun", episodeId);

    expect(viewRows("sigrun")).toHaveLength(0);
    expect(viewRows("jan")).toHaveLength(1);
    expect(eventCount()).toBe(1);
  });

  test("deleting the last participant deletes the event (trigger)", () => {
    const episodeId = firstEpisodeId();
    sharedWatch(episodeId, ["jan", "sigrun"]);

    unwatchEpisode("sigrun", episodeId);
    unwatchEpisode("jan", episodeId);

    expect(eventCount()).toBe(0);
  });

  test("deleteWatch removes one participant by watch id", () => {
    const episodeId = firstEpisodeId();
    sharedWatch(episodeId, ["jan", "sigrun"]);
    const janWatchId = viewRows("jan")[0].id;

    expect(deleteWatch("sigrun", "episode", janWatchId)).toBe(false);
    expect(deleteWatch("jan", "episode", janWatchId)).toBe(true);

    expect(viewRows("jan")).toHaveLength(0);
    expect(viewRows("sigrun")).toHaveLength(1);
  });

  test("deleting a user keeps the event for the others and clears the actor", () => {
    const episodeId = firstEpisodeId();
    sharedWatch(episodeId, ["jan", "sigrun"]);

    testDb.delete(user).where(eq(user.id, "jan")).run();

    const sigrun = viewRows("sigrun");
    expect(sigrun).toHaveLength(1);
    expect(sigrun[0].actorUserId).toBeNull();
  });

  test("changing an event's time updates every participant (trigger)", () => {
    const episodeId = firstEpisodeId();
    const eventId = sharedWatch(episodeId, ["jan", "sigrun"]);
    const later = new Date("2026-02-01T20:00:00Z");

    testDb
      .update(episodeWatchEvents)
      .set({ watchedAt: later })
      .where(eq(episodeWatchEvents.id, eventId))
      .run();

    expect(viewRows("jan")[0].watchedAt).toEqual(later);
    expect(viewRows("sigrun")[0].watchedAt).toEqual(later);
  });

  test("deleting the only participant's account removes the event via cascade + trigger", () => {
    const episodeId = firstEpisodeId();
    sharedWatch(episodeId, ["jan"]);

    testDb.delete(user).where(eq(user.id, "jan")).run();

    expect(eventCount()).toBe(0);
  });
});
