import { sql } from "drizzle-orm";
import {
  index,
  int,
  real,
  sqliteTable,
  sqliteView,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Helper for UUID primary keys
const uuidPk = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => Bun.randomUUIDv7());

// ─── Better Auth tables ──────────────────────────────────────────────

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: int("emailVerified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  role: text("role").default("user"),
  banned: int("banned", { mode: "boolean" }).default(false),
  banReason: text("banReason"),
  banExpires: int("banExpires", { mode: "timestamp" }),
  createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
  updatedAt: int("updatedAt", { mode: "timestamp" }).notNull(),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: int("expiresAt", { mode: "timestamp" }).notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  impersonatedBy: text("impersonatedBy"),
  createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
  updatedAt: int("updatedAt", { mode: "timestamp" }).notNull(),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: int("accessTokenExpiresAt", { mode: "timestamp" }),
  refreshTokenExpiresAt: int("refreshTokenExpiresAt", { mode: "timestamp" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
  updatedAt: int("updatedAt", { mode: "timestamp" }).notNull(),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: int("expiresAt", { mode: "timestamp" }).notNull(),
  createdAt: int("createdAt", { mode: "timestamp" }),
  updatedAt: int("updatedAt", { mode: "timestamp" }),
});

// ─── Genres ─────────────────────────────────────────────────────────

export const genres = sqliteTable("genres", {
  id: int("id").primaryKey(),
  name: text("name").notNull(),
});

export const titleGenres = sqliteTable(
  "titleGenres",
  {
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    genreId: int("genreId")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("titleGenres_titleId_genreId").on(table.titleId, table.genreId),
    index("titleGenres_genreId").on(table.genreId),
  ],
);

// ─── App tables ──────────────────────────────────────────────────────

export const titles = sqliteTable(
  "titles",
  {
    id: uuidPk(),
    tmdbId: int("tmdbId").notNull(),
    tvdbId: int("tvdbId"),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    title: text("title").notNull(),
    originalTitle: text("originalTitle"),
    overview: text("overview"),
    releaseDate: text("releaseDate"),
    firstAirDate: text("firstAirDate"),
    posterPath: text("posterPath"),
    posterThumbHash: text("posterThumbHash"),
    backdropPath: text("backdropPath"),
    backdropThumbHash: text("backdropThumbHash"),
    popularity: real("popularity"),
    voteAverage: real("voteAverage"),
    voteCount: int("voteCount"),
    status: text("status"),
    contentRating: text("contentRating"),
    imdbId: text("imdbId"),
    originalLanguage: text("originalLanguage"),
    runtimeMinutes: int("runtimeMinutes"),
    colorPalette: text("colorPalette"),
    trailerVideoKey: text("trailerVideoKey"),
    // When each enrichment was last fetched from TMDB, even if TMDB returned nothing.
    creditsCheckedAt: int("creditsCheckedAt", { mode: "timestamp" }),
    availabilityCheckedAt: int("availabilityCheckedAt", { mode: "timestamp" }),
    recommendationsCheckedAt: int("recommendationsCheckedAt", { mode: "timestamp" }),
    trailerCheckedAt: int("trailerCheckedAt", { mode: "timestamp" }),
    tvdbCheckedAt: int("tvdbCheckedAt", { mode: "timestamp" }),
    lastFetchedAt: int("lastFetchedAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("titles_tmdbId_type_unique").on(table.tmdbId, table.type),
    index("titles_type_releaseDate").on(table.type, table.releaseDate),
    index("titles_type_firstAirDate").on(table.type, table.firstAirDate),
    index("titles_lastFetchedAt").on(table.lastFetchedAt),
    index("titles_type_status_lastFetchedAt").on(table.type, table.status, table.lastFetchedAt),
  ],
);

export const seasons = sqliteTable(
  "seasons",
  {
    id: uuidPk(),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    seasonNumber: int("seasonNumber").notNull(),
    name: text("name"),
    overview: text("overview"),
    posterPath: text("posterPath"),
    posterThumbHash: text("posterThumbHash"),
    airDate: text("airDate"),
    lastFetchedAt: int("lastFetchedAt", { mode: "timestamp" }),
  },
  (table) => [uniqueIndex("seasons_titleId_seasonNumber").on(table.titleId, table.seasonNumber)],
);

export const episodes = sqliteTable(
  "episodes",
  {
    id: uuidPk(),
    seasonId: text("seasonId")
      .notNull()
      .references(() => seasons.id, { onDelete: "cascade" }),
    episodeNumber: int("episodeNumber").notNull(),
    name: text("name"),
    overview: text("overview"),
    stillPath: text("stillPath"),
    stillThumbHash: text("stillThumbHash"),
    airDate: text("airDate"),
    runtimeMinutes: int("runtimeMinutes"),
  },
  (table) => [
    uniqueIndex("episodes_seasonId_episodeNumber").on(table.seasonId, table.episodeNumber),
    index("episodes_airDate").on(table.airDate),
  ],
);

export const userTitleStatus = sqliteTable(
  "userTitleStatus",
  {
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["watchlist", "in_progress", "completed"],
    }).notNull(),
    addedAt: int("addedAt", { mode: "timestamp" }).notNull(),
    updatedAt: int("updatedAt", { mode: "timestamp" }).notNull(),
    /** Who added the title, when not the user themself (e.g. a group member). */
    addedByUserId: text("addedByUserId").references(() => user.id, { onDelete: "set null" }),
    /** Who last changed the status, when not the user themself. */
    updatedByUserId: text("updatedByUserId").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("userTitleStatus_userId_titleId").on(table.userId, table.titleId),
    index("userTitleStatus_userId_status").on(table.userId, table.status),
  ],
);

const watchSourceEnum = ["manual", "import", "plex", "jellyfin", "emby"] as const;

/** One viewing of a movie. Who took part is in `movieWatchParticipants`. */
export const movieWatchEvents = sqliteTable(
  "movieWatchEvents",
  {
    id: uuidPk(),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    watchedAt: int("watchedAt", { mode: "timestamp" }).notNull(),
    source: text("source", { enum: watchSourceEnum }).notNull().default("manual"),
    /** Who logged the event. Null if that user was deleted. */
    actorUserId: text("actorUserId").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index("movieWatchEvents_titleId").on(table.titleId),
    index("movieWatchEvents_watchedAt").on(table.watchedAt),
  ],
);

export const movieWatchParticipants = sqliteTable(
  "movieWatchParticipants",
  {
    id: uuidPk(),
    eventId: text("eventId")
      .notNull()
      .references(() => movieWatchEvents.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Copies of the event's titleId/watchedAt, so per-user lookups and history
    // ordering can use an index. Kept in sync by the `movieWatchEvents_sync`
    // trigger.
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    watchedAt: int("watchedAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("movieWatchParticipants_eventId_userId").on(table.eventId, table.userId),
    index("movieWatchParticipants_userId_watchedAt").on(table.userId, table.watchedAt),
    index("movieWatchParticipants_userId_titleId").on(table.userId, table.titleId),
    // For the cascade when a title is deleted.
    index("movieWatchParticipants_titleId").on(table.titleId),
  ],
);

/**
 * Read-only view with the shape of the former `userMovieWatches` table: one
 * row per participant of a movie watch event. `id` is the participant id.
 * Writes go to the two tables above.
 */
export const userMovieWatches = sqliteView("userMovieWatches", {
  id: text("id").notNull(),
  userId: text("userId").notNull(),
  titleId: text("titleId").notNull(),
  watchedAt: int("watchedAt", { mode: "timestamp" }).notNull(),
  source: text("source", { enum: watchSourceEnum }).notNull(),
  eventId: text("eventId").notNull(),
  actorUserId: text("actorUserId"),
}).as(
  sql`SELECT p."id" AS "id", p."userId" AS "userId", p."titleId" AS "titleId", p."watchedAt" AS "watchedAt", e."source" AS "source", e."id" AS "eventId", e."actorUserId" AS "actorUserId" FROM "movieWatchParticipants" p JOIN "movieWatchEvents" e ON e."id" = p."eventId"`,
);

/** One viewing of an episode. Who took part is in `episodeWatchParticipants`. */
export const episodeWatchEvents = sqliteTable(
  "episodeWatchEvents",
  {
    id: uuidPk(),
    episodeId: text("episodeId")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    watchedAt: int("watchedAt", { mode: "timestamp" }).notNull(),
    source: text("source", { enum: watchSourceEnum }).notNull().default("manual"),
    /** Who logged the event. Null if that user was deleted. */
    actorUserId: text("actorUserId").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index("episodeWatchEvents_episodeId").on(table.episodeId),
    index("episodeWatchEvents_watchedAt").on(table.watchedAt),
  ],
);

export const episodeWatchParticipants = sqliteTable(
  "episodeWatchParticipants",
  {
    id: uuidPk(),
    eventId: text("eventId")
      .notNull()
      .references(() => episodeWatchEvents.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Copies of the event's episodeId/watchedAt, so per-user lookups and
    // history ordering can use an index. Kept in sync by the
    // `episodeWatchEvents_sync` trigger.
    episodeId: text("episodeId")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    watchedAt: int("watchedAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("episodeWatchParticipants_eventId_userId").on(table.eventId, table.userId),
    index("episodeWatchParticipants_userId_watchedAt").on(table.userId, table.watchedAt),
    index("episodeWatchParticipants_userId_episodeId").on(table.userId, table.episodeId),
    // For the cascade when an episode is deleted.
    index("episodeWatchParticipants_episodeId").on(table.episodeId),
  ],
);

/**
 * Read-only view with the shape of the former `userEpisodeWatches` table:
 * one row per participant of an episode watch event. `id` is the
 * participant id. Writes go to the two tables above.
 */
export const userEpisodeWatches = sqliteView("userEpisodeWatches", {
  id: text("id").notNull(),
  userId: text("userId").notNull(),
  episodeId: text("episodeId").notNull(),
  watchedAt: int("watchedAt", { mode: "timestamp" }).notNull(),
  source: text("source", { enum: watchSourceEnum }).notNull(),
  eventId: text("eventId").notNull(),
  actorUserId: text("actorUserId"),
}).as(
  sql`SELECT p."id" AS "id", p."userId" AS "userId", p."episodeId" AS "episodeId", p."watchedAt" AS "watchedAt", e."source" AS "source", e."id" AS "eventId", e."actorUserId" AS "actorUserId" FROM "episodeWatchParticipants" p JOIN "episodeWatchEvents" e ON e."id" = p."eventId"`,
);

export const userRatings = sqliteTable(
  "userRatings",
  {
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    ratingStars: int("ratingStars").notNull(),
    ratedAt: int("ratedAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("userRatings_userId_titleId").on(table.userId, table.titleId)],
);

// ─── Platforms & Availability ────────────────────────────────────────

// ─── Groups ──────────────────────────────────────────────────────────
// A group is a circle of trust: every member can share titles, invite people
// and manage other members. Sharing a title only sets defaults (who takes part
// in a watch logged on it); watch history itself lives in the participants
// tables above.

export const groups = sqliteTable("groups", {
  id: uuidPk(),
  name: text("name").notNull(),
  createdBy: text("createdBy").references(() => user.id, { onDelete: "set null" }),
  createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
});

/** Membership. A group is deleted with its last member (`groupMembers_cleanup` trigger). */
export const groupMembers = sqliteTable(
  "groupMembers",
  {
    groupId: text("groupId")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    joinedAt: int("joinedAt", { mode: "timestamp" }).notNull(),
    /** Share every title the member adds to their library with the group. */
    autoShare: int("autoShare", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    uniqueIndex("groupMembers_groupId_userId").on(table.groupId, table.userId),
    index("groupMembers_userId").on(table.userId),
  ],
);

/** Single-use invite links. Only a SHA-256 hash of the token is stored. */
export const groupInvites = sqliteTable(
  "groupInvites",
  {
    id: uuidPk(),
    groupId: text("groupId")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    tokenHash: text("tokenHash").notNull(),
    createdBy: text("createdBy").references(() => user.id, { onDelete: "set null" }),
    createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
    expiresAt: int("expiresAt", { mode: "timestamp" }).notNull(),
    usedAt: int("usedAt", { mode: "timestamp" }),
    usedBy: text("usedBy").references(() => user.id, { onDelete: "set null" }),
    revokedAt: int("revokedAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("groupInvites_tokenHash").on(table.tokenHash),
    index("groupInvites_groupId").on(table.groupId),
  ],
);

export const groupSharedTitles = sqliteTable(
  "groupSharedTitles",
  {
    groupId: text("groupId")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    sharedBy: text("sharedBy").references(() => user.id, { onDelete: "set null" }),
    sharedAt: int("sharedAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("groupSharedTitles_groupId_titleId").on(table.groupId, table.titleId),
    index("groupSharedTitles_titleId").on(table.titleId),
  ],
);

/** Members who watch a shared title along: the default participants of a new watch. */
export const groupTitleFollowers = sqliteTable(
  "groupTitleFollowers",
  {
    groupId: text("groupId")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("groupTitleFollowers_groupId_titleId_userId").on(
      table.groupId,
      table.titleId,
      table.userId,
    ),
    index("groupTitleFollowers_userId").on(table.userId),
  ],
);

export const platforms = sqliteTable("platforms", {
  id: uuidPk(),
  name: text("name").notNull(),
  logoPath: text("logoPath"),
  urlTemplate: text("urlTemplate"),
  isSubscription: int("isSubscription", { mode: "boolean" }).notNull().default(true),
});

export const platformTmdbIds = sqliteTable(
  "platformTmdbIds",
  {
    platformId: text("platformId")
      .notNull()
      .references(() => platforms.id, { onDelete: "cascade" }),
    tmdbProviderId: int("tmdbProviderId").notNull(),
  },
  (table) => [
    uniqueIndex("platformTmdbIds_tmdbProviderId_unique").on(table.tmdbProviderId),
    index("platformTmdbIds_platformId").on(table.platformId),
  ],
);

export const titleAvailability = sqliteTable(
  "titleAvailability",
  {
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    platformId: text("platformId")
      .notNull()
      .references(() => platforms.id, { onDelete: "cascade" }),
    offerType: text("offerType", {
      enum: ["flatrate", "rent", "buy", "free", "ads"],
    }).notNull(),
    region: text("region").notNull().default("US"),
    lastFetchedAt: int("lastFetchedAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("titleAvailability_unique").on(
      table.titleId,
      table.platformId,
      table.offerType,
      table.region,
    ),
    index("titleAvailability_titleId").on(table.titleId),
    index("titleAvailability_platformId").on(table.platformId),
  ],
);

export const userPlatforms = sqliteTable(
  "userPlatforms",
  {
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    platformId: text("platformId")
      .notNull()
      .references(() => platforms.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("userPlatforms_userId_platformId").on(table.userId, table.platformId),
    index("userPlatforms_userId").on(table.userId),
  ],
);

export const titleRecommendations = sqliteTable(
  "titleRecommendations",
  {
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    recommendedTitleId: text("recommendedTitleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    source: text("source", {
      enum: ["tmdb_similar", "tmdb_recommendations"],
    }).notNull(),
    rank: int("rank").notNull(),
    lastFetchedAt: int("lastFetchedAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("titleRecommendations_unique").on(
      table.titleId,
      table.recommendedTitleId,
      table.source,
    ),
    index("titleRecommendations_titleId_rank").on(table.titleId, table.rank),
  ],
);

// ─── Persons & Cast ─────────────────────────────────────────────────

export const persons = sqliteTable(
  "persons",
  {
    id: uuidPk(),
    tmdbId: int("tmdbId").notNull(),
    name: text("name").notNull(),
    biography: text("biography"),
    birthday: text("birthday"),
    deathday: text("deathday"),
    placeOfBirth: text("placeOfBirth"),
    profilePath: text("profilePath"),
    profileThumbHash: text("profileThumbHash"),
    knownForDepartment: text("knownForDepartment"),
    popularity: real("popularity"),
    imdbId: text("imdbId"),
    lastFetchedAt: int("lastFetchedAt", { mode: "timestamp" }),
    filmographyLastFetchedAt: int("filmographyLastFetchedAt", {
      mode: "timestamp",
    }),
  },
  (table) => [
    uniqueIndex("persons_tmdbId_unique").on(table.tmdbId),
    index("persons_name").on(table.name),
  ],
);

export const titleCast = sqliteTable(
  "titleCast",
  {
    id: uuidPk(),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    personId: text("personId")
      .notNull()
      .references(() => persons.id, { onDelete: "cascade" }),
    character: text("character"),
    department: text("department").notNull().default("Acting"),
    job: text("job"),
    displayOrder: int("displayOrder").notNull().default(0),
    episodeCount: int("episodeCount"),
    lastFetchedAt: int("lastFetchedAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("titleCast_unique").on(
      table.titleId,
      table.personId,
      table.department,
      table.character,
    ),
    index("titleCast_titleId_displayOrder").on(table.titleId, table.displayOrder),
    index("titleCast_personId").on(table.personId),
  ],
);

export const personFilmography = sqliteTable(
  "personFilmography",
  {
    id: uuidPk(),
    personId: text("personId")
      .notNull()
      .references(() => persons.id, { onDelete: "cascade" }),
    titleId: text("titleId")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    character: text("character"),
    department: text("department").notNull().default("Acting"),
    job: text("job"),
    displayOrder: int("displayOrder").notNull().default(0),
  },
  (table) => [
    index("personFilmography_personId_displayOrder").on(table.personId, table.displayOrder),
    index("personFilmography_titleId").on(table.titleId),
  ],
);

// ─── Integrations ───────────────────────────────────────────────────

export const integrations = sqliteTable(
  "integrations",
  {
    id: uuidPk(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    type: text("type", { enum: ["webhook", "list"] }).notNull(),
    token: text("token").notNull().unique(),
    enabled: int("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
    lastEventAt: int("lastEventAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("integrations_userId_provider").on(table.userId, table.provider),
    uniqueIndex("integrations_token").on(table.token),
  ],
);

export const integrationEvents = sqliteTable(
  "integrationEvents",
  {
    id: uuidPk(),
    integrationId: text("integrationId")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    eventType: text("eventType"),
    mediaType: text("mediaType"),
    mediaTitle: text("mediaTitle"),
    status: text("status", {
      enum: ["success", "ignored", "error"],
    }).notNull(),
    errorMessage: text("errorMessage"),
    receivedAt: int("receivedAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("integrationEvents_integrationId_receivedAt").on(table.integrationId, table.receivedAt),
  ],
);

// ─── Cron Run History ────────────────────────────────────────────────

export const cronRuns = sqliteTable(
  "cronRuns",
  {
    id: uuidPk(),
    jobName: text("jobName").notNull(),
    status: text("status", {
      enum: ["running", "success", "error"],
    }).notNull(),
    startedAt: int("startedAt", { mode: "timestamp" }).notNull(),
    finishedAt: int("finishedAt", { mode: "timestamp" }),
    durationMs: int("durationMs"),
    errorMessage: text("errorMessage"),
  },
  (table) => [index("cronRuns_jobName_startedAt").on(table.jobName, table.startedAt)],
);

// ─── Import Jobs ────────────────────────────────────────────────────

export const importJobs = sqliteTable(
  "importJobs",
  {
    id: uuidPk(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    source: text("source", {
      enum: ["trakt", "simkl", "letterboxd", "sofa"],
    }).notNull(),
    status: text("status", {
      enum: ["pending", "running", "success", "error", "cancelled"],
    }).notNull(),
    payload: text("payload").notNull(),
    importWatches: int("importWatches", { mode: "boolean" }).notNull(),
    importWatchlist: int("importWatchlist", { mode: "boolean" }).notNull(),
    importRatings: int("importRatings", { mode: "boolean" }).notNull(),
    totalItems: int("totalItems").notNull().default(0),
    processedItems: int("processedItems").notNull().default(0),
    importedCount: int("importedCount").notNull().default(0),
    skippedCount: int("skippedCount").notNull().default(0),
    failedCount: int("failedCount").notNull().default(0),
    currentMessage: text("currentMessage"),
    errors: text("errors"),
    warnings: text("warnings"),
    createdAt: int("createdAt", { mode: "timestamp" }).notNull(),
    startedAt: int("startedAt", { mode: "timestamp" }),
    finishedAt: int("finishedAt", { mode: "timestamp" }),
  },
  (table) => [
    index("importJobs_userId_createdAt").on(table.userId, table.createdAt),
    index("importJobs_status").on(table.status),
    uniqueIndex("importJobs_active_user")
      .on(table.userId)
      .where(sql`${table.status} in ('pending', 'running')`),
  ],
);

// ─── App Settings ───────────────────────────────────────────────────

export const appSettings = sqliteTable("appSettings", {
  key: text("key").primaryKey(),
  value: text("value"),
});
