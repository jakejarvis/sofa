import path from "node:path";
import { fileURLToPath } from "node:url";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

import * as schema from "@sofa/db/schema";

const {
  user,
  titles,
  seasons,
  episodes,
  movieWatchEvents,
  movieWatchParticipants,
  episodeWatchEvents,
  episodeWatchParticipants,
  userTitleStatus,
  userRatings,
  platformTmdbIds,
  platforms,
  titleAvailability,
  userPlatforms,
  titleRecommendations,
  integrations,
} = schema;

export const testClient = new Database(":memory:");
testClient.pragma("foreign_keys = ON");
export const testDb = drizzle({ client: testClient });

export function applyMigrations() {
  const dbPkgDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "db",
    "drizzle",
  );
  migrate(testDb, { migrationsFolder: dbPkgDir });
}

export function clearAllTables() {
  const tables = testClient
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '__drizzle%'")
    .all() as { name: string }[];
  testClient.pragma("foreign_keys = OFF");
  for (const { name } of tables) {
    testClient.exec(`DELETE FROM "${name}"`);
  }
  testClient.pragma("foreign_keys = ON");
}

const now = new Date();

export function insertUser(id = "user-1") {
  testDb
    .insert(user)
    .values({
      id,
      name: "Test User",
      email: `${id}@test.com`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return id;
}

export function insertTitle(
  overrides: {
    id?: string;
    tmdbId?: number;
    tvdbId?: number;
    type?: "movie" | "tv";
    title?: string;
    releaseDate?: string;
    posterPath?: string;
    status?: string;
  } = {},
) {
  const id = overrides.id ?? "title-1";
  testDb
    .insert(titles)
    .values({
      id,
      tmdbId: overrides.tmdbId ?? 12345,
      tvdbId: overrides.tvdbId,
      type: overrides.type ?? "movie",
      title: overrides.title ?? "Test Movie",
      releaseDate: overrides.releaseDate,
      posterPath: overrides.posterPath,
      status: overrides.status,
    })
    .run();
  return id;
}

export function insertTvShow(
  titleId = "tv-1",
  tmdbId = 99999,
  seasonCount = 1,
  epsPerSeason = 3,
  options: { title?: string; airDates?: string[]; status?: string } = {},
) {
  insertTitle({
    id: titleId,
    tmdbId,
    type: "tv",
    title: options.title ?? "Test Show",
    status: options.status,
  });
  const episodeIds: string[] = [];
  let airDateIdx = 0;
  for (let s = 1; s <= seasonCount; s++) {
    const seasonId = `${titleId}-s${s}`;
    testDb.insert(seasons).values({ id: seasonId, titleId, seasonNumber: s }).run();
    for (let e = 1; e <= epsPerSeason; e++) {
      const epId = `${titleId}-s${s}e${e}`;
      testDb
        .insert(episodes)
        .values({
          id: epId,
          seasonId,
          episodeNumber: e,
          name: `S${s}E${e}`,
          airDate: options.airDates?.[airDateIdx],
        })
        .run();
      episodeIds.push(epId);
      airDateIdx++;
    }
  }
  return { titleId, episodeIds };
}

type WatchSource = "manual" | "import" | "plex" | "jellyfin" | "emby";

/** Insert a movie watch event with a single participant. `id` sets the participant (watch) id. */
export function insertMovieWatch(
  userId: string,
  titleId: string,
  watchedAt?: Date,
  options: { id?: string; source?: WatchSource } = {},
) {
  const at = watchedAt ?? new Date();
  const event = testDb
    .insert(movieWatchEvents)
    .values({ titleId, watchedAt: at, source: options.source ?? "manual", actorUserId: userId })
    .returning({ id: movieWatchEvents.id })
    .get();
  testDb
    .insert(movieWatchParticipants)
    .values({
      ...(options.id ? { id: options.id } : {}),
      eventId: event.id,
      userId,
      titleId,
      watchedAt: at,
    })
    .run();
}

/** Insert a watch event with a single participant. `id` sets the participant (watch) id. */
export function insertEpisodeWatch(
  userId: string,
  episodeId: string,
  watchedAt?: Date,
  options: { id?: string; source?: WatchSource } = {},
) {
  const at = watchedAt ?? new Date();
  const event = testDb
    .insert(episodeWatchEvents)
    .values({
      episodeId,
      watchedAt: at,
      source: options.source ?? "manual",
      actorUserId: userId,
    })
    .returning({ id: episodeWatchEvents.id })
    .get();
  testDb
    .insert(episodeWatchParticipants)
    .values({
      ...(options.id ? { id: options.id } : {}),
      eventId: event.id,
      userId,
      episodeId,
      watchedAt: at,
    })
    .run();
}

export function insertStatus(
  userId: string,
  titleId: string,
  status: "watchlist" | "in_progress" | "completed",
) {
  const timestamp = new Date();
  testDb
    .insert(userTitleStatus)
    .values({ userId, titleId, status, addedAt: timestamp, updatedAt: timestamp })
    .run();
}

export function insertRating(userId: string, titleId: string, ratingStars: number) {
  testDb.insert(userRatings).values({ userId, titleId, ratingStars, ratedAt: new Date() }).run();
}

export function insertPlatform(
  overrides: {
    id?: string;
    name?: string;
    tmdbProviderId?: number;
    tmdbProviderIds?: number[];
    logoPath?: string;
    urlTemplate?: string;
  } = {},
) {
  const id = overrides.id ?? "platform-1";
  testDb
    .insert(platforms)
    .values({
      id,
      name: overrides.name ?? "Netflix",
      logoPath: overrides.logoPath ?? "/logo.png",
      urlTemplate: overrides.urlTemplate ?? "https://www.netflix.com/search?q={title}",
    })
    .run();

  const tmdbIds = overrides.tmdbProviderIds ?? [overrides.tmdbProviderId ?? 8];
  for (const tmdbId of tmdbIds) {
    testDb.insert(platformTmdbIds).values({ platformId: id, tmdbProviderId: tmdbId }).run();
  }
  return id;
}

export function insertTitleAvailability(
  titleId: string,
  platformId: string,
  overrides: {
    offerType?: "flatrate" | "rent" | "buy" | "free" | "ads";
    region?: string;
  } = {},
) {
  testDb
    .insert(titleAvailability)
    .values({
      titleId,
      platformId,
      offerType: overrides.offerType ?? "flatrate",
      region: overrides.region ?? "US",
      lastFetchedAt: new Date(),
    })
    .run();
}

export function insertUserPlatform(userId: string, platformId: string) {
  testDb.insert(userPlatforms).values({ userId, platformId }).run();
}

export function insertIntegration(userId: string, provider: string, token = "test-token") {
  const type = provider === "sonarr" || provider === "radarr" ? "list" : "webhook";
  return testDb
    .insert(integrations)
    .values({
      userId,
      provider,
      type,
      token,
      enabled: true,
      createdAt: new Date(),
    })
    .returning()
    .get();
}

export function insertRecommendation(
  titleId: string,
  recommendedTitleId: string,
  overrides: {
    source?: "tmdb_recommendations" | "tmdb_similar";
    rank?: number;
  } = {},
) {
  testDb
    .insert(titleRecommendations)
    .values({
      titleId,
      recommendedTitleId,
      source: overrides.source ?? "tmdb_recommendations",
      rank: overrides.rank ?? 1,
    })
    .run();
}

export {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
