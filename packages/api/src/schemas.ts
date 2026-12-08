import { z } from "zod";

// ─── Shared input schemas ─────────────────────────────────────

export const IdParam = z.object({
  id: z.string().min(1).describe("Internal UUIDv7 identifier"),
});
export const ProviderParam = z.object({
  provider: z
    .enum(["plex", "jellyfin", "emby", "sonarr", "radarr"])
    .describe("Media server provider type"),
});
export const FilenameParam = z.object({
  filename: z.string().min(1).describe("Backup filename"),
});
export const MediaTypeParam = z.object({
  type: z.enum(["movie", "tv"]).describe("Media type filter"),
});
export const TrendingTypeParam = z.object({
  type: z.enum(["all", "movie", "tv"]).describe("Trending category: all, movie, or tv"),
});
// ─── Pagination ──────────────────────────────────────────────

/** Page param for TMDB-backed endpoints (fixed ~20 items/page from TMDB) */
export const PageParam = z.object({
  page: z.number().int().min(1).max(500).default(1).describe("Page number (1-indexed)"),
});

/** Page + limit for locally-paginated endpoints */
export const PaginatedInput = z.object({
  page: z.number().int().min(1).max(500).default(1).describe("Page number (1-indexed)"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe("Results per page (1-100, default 20)"),
});

export const PaginationMeta = z.object({
  page: z.number().describe("Current page number"),
  totalPages: z.number().describe("Total number of pages available"),
  totalResults: z.number().describe("Total number of results across all pages"),
});

// ─── Title inputs ──────────────────────────────────────────────

export const UpdateStatusInput = z
  .object({
    id: z.string().min(1).describe("Title ID"),
    status: z
      .enum(["watchlist"])
      .nullable()
      .describe(
        "Set to watchlist to add to library, or null to remove. Other transitions happen via watch endpoints.",
      ),
  })
  .meta({ description: "Add a title to the user's watchlist or remove from library" });

export const UpdateRatingInput = z
  .object({
    id: z.string().min(1).describe("Title ID"),
    stars: z.number().int().min(0).max(5).describe("Star rating from 0 (clear) to 5"),
  })
  .meta({ description: "Set or clear a star rating for a title" });

export const WatchScope = z
  .enum(["movie", "episode", "season", "series"])
  .describe("What the IDs refer to: movie title, episode, season, or entire TV series");

const ParticipantIds = z
  .array(z.string().min(1))
  .max(50)
  .optional()
  .describe(
    "Users who watched along with you (you are always included). Must be members of your group. Defaults to the title's group followers if it is shared with your group, otherwise just you.",
  );

const ForEveryone = z
  .boolean()
  .optional()
  .describe(
    "Remove the whole watch events for every participant, instead of only removing yourself from them",
  );

export const WatchInput = z
  .object({
    scope: WatchScope,
    ids: z.array(z.string().min(1)).min(1).max(20000).describe("IDs to mark as watched"),
    participantIds: ParticipantIds,
  })
  .meta({ description: "Mark one or more items as watched" });

export const UnwatchInput = z
  .object({
    scope: WatchScope,
    ids: z.array(z.string().min(1)).min(1).max(20000).describe("IDs to unwatch"),
    forEveryone: ForEveryone,
  })
  .meta({ description: "Remove watch records for one or more items" });

// ─── Search / Discover inputs ──────────────────────────────────

export const SearchInput = z
  .object({
    query: z.string().min(1).max(200).describe("Search query text"),
    type: z
      .enum(["movie", "tv", "person"])
      .optional()
      .describe("Optional type filter to narrow results"),
  })
  .merge(PageParam)
  .meta({ description: "Search query with optional type filter" });

export const DiscoverInput = z
  .object({
    type: z.enum(["movie", "tv"]).describe("Media type to discover"),
    genreId: z.number().int().optional().describe("TMDB genre ID to filter by"),
    yearMin: z.number().int().min(1900).max(2100).optional().describe("Minimum release year"),
    yearMax: z.number().int().min(1900).max(2100).optional().describe("Maximum release year"),
    ratingMin: z.number().min(0).max(10).optional().describe("Minimum TMDB vote average"),
    sortBy: z
      .enum([
        "popularity.desc",
        "vote_average.desc",
        "primary_release_date.desc",
        "primary_release_date.asc",
      ])
      .optional()
      .describe("Sort order for results"),
    language: z
      .string()
      .length(2)
      .regex(/^[a-z]{2}$/)
      .optional()
      .describe("ISO 639-1 original language code"),
    platformId: z.string().optional().describe("Platform ID to filter by"),
  })
  .merge(PageParam)
  .meta({ description: "Genre-based discovery filters" });

// ─── Watch history input ──────────────────────────────────────

export const WatchHistoryInput = z
  .object({
    type: z.enum(["movie", "episode"]).describe("What to count: movie watches or episode watches"),
    period: z
      .enum(["today", "this_week", "this_month", "this_year"])
      .describe("Time range for the histogram"),
  })
  .meta({ description: "Filters for watch history chart data" });

// ─── Watch history list ────────────────────────────────────────

const watchSource = z.enum(["manual", "import", "plex", "jellyfin", "emby"]);

export const WatchHistoryListInput = z
  .object({
    limit: z.number().int().min(1).max(50).default(30).describe("Maximum items to return"),
    cursor: z.string().optional().describe("Opaque cursor from a previous response's nextCursor"),
    type: z.enum(["movie", "tv"]).optional().describe("Only movies or only TV episodes"),
    source: watchSource.optional().describe("Only watches logged by this source"),
  })
  .meta({ description: "Filters and pagination for watch history" });

const MIN_WATCHED_AT_MS = Date.UTC(1900, 0, 1);
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export const DeleteWatchInput = z
  .object({
    kind: z.enum(["movie", "episode"]).describe("Whether the watch is a movie or an episode"),
    watchId: z.string().min(1).describe("Watch record ID (from the history list)"),
    forEveryone: ForEveryone,
  })
  .meta({ description: "Identifies a single watch record to remove" });

export const LogWatchInput = z
  .object({
    kind: z.enum(["movie", "episode"]).describe("Whether id is a movie title ID or an episode ID"),
    id: z.string().min(1).describe("Movie title ID or episode ID"),
    watchedAt: z
      .string()
      .datetime({ offset: true })
      .refine((value) => {
        const ms = Date.parse(value);
        return ms >= MIN_WATCHED_AT_MS && ms <= Date.now() + MAX_FUTURE_SKEW_MS;
      }, "watchedAt must be between 1900-01-01 and now")
      .describe("ISO 8601 timestamp of when it was watched"),
    participantIds: ParticipantIds,
  })
  .meta({ description: "A watch to log at a specific date and time" });

export const PersonSummarySchema = z
  .object({
    id: z.string().describe("User ID"),
    name: z.string().describe("Display name"),
    image: z.string().nullable().describe("Avatar URL"),
  })
  .meta({ description: "A user of this Sofa instance" });

export const WatchHistoryItemSchema = z
  .object({
    watchId: z.string().describe("Watch record ID"),
    eventId: z.string().describe("Watch event ID, shared by everyone who watched together"),
    kind: z.enum(["movie", "episode"]).describe("Whether this watch is a movie or an episode"),
    watchedAt: z.string().describe("ISO 8601 timestamp of the watch"),
    source: watchSource.describe("How the watch was logged"),
    actorUserId: z
      .string()
      .nullable()
      .describe("Who logged the watch (null if their account was deleted)"),
    participants: z
      .array(PersonSummarySchema)
      .describe("Everyone who watched it together, including you"),
    title: z
      .object({
        id: z.string().describe("Title ID"),
        title: z.string().describe("Display title"),
        type: z.enum(["movie", "tv"]).describe("Title type"),
        posterPath: z.string().nullable().describe("Poster image URL"),
        posterThumbHash: z.string().nullable().describe("Poster ThumbHash placeholder"),
      })
      .describe("The movie or show"),
    episode: z
      .object({
        id: z.string().describe("Episode ID"),
        seasonNumber: z.number().describe("Season number"),
        episodeNumber: z.number().describe("Episode number"),
        name: z.string().nullable().describe("Episode name"),
      })
      .nullable()
      .describe("Episode details (null for movies)"),
  })
  .meta({ description: "A single watch event" });

export const WatchHistoryListOutput = z
  .object({
    items: z.array(WatchHistoryItemSchema).describe("Watches, newest first"),
    nextCursor: z.string().nullable().describe("Cursor for the next page, or null at the end"),
  })
  .meta({ description: "A page of watch history" });

// ─── Groups ────────────────────────────────────────────────────

const GroupId = z.string().min(1).describe("Group ID");
const GroupName = z.string().trim().min(1).max(100).describe("Group name");

export const GroupMemberSchema = PersonSummarySchema.extend({
  joinedAt: z.string().describe("ISO 8601 timestamp of when they joined"),
  autoShare: z
    .boolean()
    .describe("Whether titles this member adds to their library are shared with the group"),
}).meta({ description: "A member of a group" });

export const GroupOutput = z
  .object({
    id: GroupId,
    name: z.string().describe("Group name"),
    createdAt: z.string().describe("ISO 8601 creation timestamp"),
    members: z.array(GroupMemberSchema).describe("Members, in order of joining"),
  })
  .meta({ description: "A group of people who watch together" });

export const MyGroupOutput = z
  .object({ group: GroupOutput.nullable().describe("Your group, or null if you have none") })
  .meta({ description: "The current user's group" });

export const CreateGroupInput = z.object({ name: GroupName });
export const RenameGroupInput = z.object({ groupId: GroupId, name: GroupName });
export const GroupIdInput = z.object({ groupId: GroupId });
export const SetAutoShareInput = z.object({
  groupId: GroupId,
  enabled: z
    .boolean()
    .describe("Share every title you add to your library with the group automatically"),
});
export const GroupMemberInput = z.object({
  groupId: GroupId,
  userId: z.string().min(1).describe("Member's user ID"),
});

export const GroupInviteSchema = z
  .object({
    id: z.string().describe("Invite ID"),
    createdAt: z.string().describe("ISO 8601 creation timestamp"),
    expiresAt: z.string().describe("ISO 8601 expiry timestamp"),
    createdBy: z.string().nullable().describe("User who created the invite"),
  })
  .meta({ description: "An unused invite link" });

export const CreatedGroupInviteOutput = GroupInviteSchema.extend({
  token: z
    .string()
    .describe("Secret invite token. Only returned once; build the invite link from it."),
}).meta({ description: "A newly created invite" });

export const RevokeGroupInviteInput = z.object({
  groupId: GroupId,
  inviteId: z.string().min(1).describe("Invite ID"),
});

export const GroupInviteTokenInput = z.object({
  token: z.string().min(1).max(200).describe("Invite token from the invite link"),
});

export const GroupInvitePreviewOutput = z
  .object({
    group: GroupOutput,
    expiresAt: z.string().describe("ISO 8601 expiry timestamp"),
    alreadyMember: z.boolean().describe("True if you are already a member of this group"),
  })
  .meta({ description: "The group an invite leads to" });

export const GroupTitleInput = z.object({
  groupId: GroupId,
  titleId: z.string().min(1).describe("Title ID"),
});

export const SetFollowingInput = GroupTitleInput.extend({
  userId: z
    .string()
    .min(1)
    .optional()
    .describe("Member to change (defaults to you; any member may change it for another)"),
  follow: z.boolean().describe("Whether the member watches this title along with the group"),
});

export const CatchUpInput = GroupTitleInput.extend({
  userId: z.string().min(1).optional().describe("Member to catch up (defaults to you)"),
});

export const CatchUpOutput = z.object({
  added: z.number().describe("Number of episodes (or movies) added to the member's history"),
});

export const SharedTitleChoice = z
  .enum(["caught_up", "watchlist", "not_interested"])
  .describe(
    "caught_up: add the group's earlier watches to the member's history; watchlist: follow without history; not_interested: stop following",
  );

export const ReviewSharedTitlesInput = z.object({
  groupId: GroupId,
  userId: z.string().min(1).optional().describe("Member to apply this for (defaults to you)"),
  items: z
    .array(z.object({ titleId: z.string().min(1), choice: SharedTitleChoice }))
    .min(1)
    .max(1000)
    .describe("A choice per shared title"),
});

export const SharedTitleSchema = z
  .object({
    title: z.object({
      id: z.string().describe("Title ID"),
      tmdbId: z.number().describe("TMDB ID"),
      title: z.string().describe("Display title"),
      type: z.enum(["movie", "tv"]).describe("Title type"),
      posterPath: z.string().nullable().describe("Poster image URL"),
      posterThumbHash: z.string().nullable().describe("Poster ThumbHash placeholder"),
    }),
    sharedBy: z.string().nullable().describe("User who shared it"),
    sharedAt: z.string().describe("ISO 8601 timestamp of sharing"),
    followerIds: z.array(z.string()).describe("Members who watch it along"),
    myStatus: z
      .enum(["watchlist", "in_progress", "completed"])
      .nullable()
      .describe("Your stored status for the title"),
    myWatched: z.number().describe("Episodes (1 for a watched movie) you have watched"),
    groupWatched: z.number().describe("Most episodes watched by any member"),
    total: z.number().describe("Episodes the title has (1 for a movie)"),
    catchUpCount: z
      .number()
      .describe("Episodes (or the movie) other members watched that you haven't"),
  })
  .meta({ description: "A title shared with a group" });

export const SharedTitlesOutput = z.object({ items: z.array(SharedTitleSchema) });

export const TitleGroupStateOutput = z
  .object({
    state: z
      .object({
        groupId: GroupId,
        groupName: z.string().describe("Group name"),
        shared: z.boolean().describe("Whether the title is shared with the group"),
        sharedBy: z.string().nullable().describe("User who shared it"),
        sharedAt: z.string().nullable().describe("ISO 8601 timestamp of sharing"),
        defaultParticipantIds: z
          .array(z.string())
          .describe("Who takes part in a watch you log on this title by default"),
        members: z.array(
          PersonSummarySchema.extend({
            following: z.boolean().describe("Whether they watch this title along"),
            watched: z.number().describe("Episodes (1 for a watched movie) they have watched"),
            total: z.number().describe("Episodes the title has (1 for a movie)"),
            catchUpCount: z
              .number()
              .describe("Episodes (or the movie) other members watched that they haven't"),
          }),
        ),
      })
      .nullable()
      .describe("Null if you are not in a group"),
  })
  .meta({ description: "A title as seen by your group" });

// ─── Integration inputs ────────────────────────────────────────

export const CreateIntegrationInput = z
  .object({
    provider: z
      .enum(["plex", "jellyfin", "emby", "sonarr", "radarr"])
      .describe("Media server provider to integrate"),
    enabled: z
      .boolean()
      .optional()
      .describe("Whether the integration starts enabled (default: true)"),
  })
  .meta({ description: "Create a new media server integration" });

// ─── Admin inputs ──────────────────────────────────────────────

export const AdminSettingsOutput = z
  .object({
    registration: z.object({
      open: z.boolean().describe("Whether new user registration is open"),
    }),
    updateCheck: z.object({
      enabled: z.boolean().describe("Whether automatic update checks are enabled"),
      updateAvailable: z.boolean().nullable().describe("Whether a newer version is available"),
      currentVersion: z.string().nullable().describe("Currently running version"),
      latestVersion: z.string().nullable().describe("Latest available version"),
      releaseUrl: z.string().nullable().describe("URL to the latest release page"),
      lastCheckedAt: z.string().nullable().describe("When the last check was performed (ISO 8601)"),
    }),
    telemetry: z.object({
      enabled: z.boolean().describe("Whether anonymous telemetry is enabled"),
      lastReportedAt: z
        .string()
        .nullable()
        .describe("ISO 8601 timestamp of the last telemetry report"),
    }),
  })
  .meta({ description: "Combined admin settings for registration, update checks, and telemetry" });

export const AdminSettingsUpdateInput = z
  .object({
    registration: z
      .object({ open: z.boolean().describe("Whether new user registration is allowed") })
      .optional(),
    updateCheck: z
      .object({ enabled: z.boolean().describe("Whether automatic update checks are enabled") })
      .optional(),
    telemetry: z
      .object({ enabled: z.boolean().describe("Whether anonymous telemetry is enabled") })
      .optional(),
  })
  .meta({ description: "Partial update to admin settings" });

const cronJobName = z.enum([
  "scheduledBackup",
  "nightlyRefreshLibrary",
  "refreshAvailability",
  "refreshRecommendations",
  "refreshTvChildren",
  "cacheImages",
  "refreshCredits",
  "updateCheck",
  "telemetryReport",
]);

export const TriggerJobInput = z
  .object({
    name: cronJobName.describe("Cron job to trigger"),
  })
  .meta({ description: "Specify which background job to trigger manually" });

const backupFrequency = z.enum(["6h", "12h", "1d", "7d"]).describe("Backup interval");

export const UpdateScheduleInput = z
  .object({
    enabled: z.boolean().optional().describe("Enable or disable scheduled backups"),
    frequency: backupFrequency.optional(),
    time: z
      .string()
      .regex(/^\d{2}:\d{2}$/, "Invalid time format")
      .refine(
        (t) => {
          const [h, m] = t.split(":").map(Number);
          return h >= 0 && h <= 23 && m >= 0 && m <= 59;
        },
        { message: "Invalid time value" },
      )
      .optional()
      .describe("Time of day to run backups (HH:MM, 24-hour format)"),
    dayOfWeek: z
      .number()
      .int()
      .min(0)
      .max(6)
      .optional()
      .describe("Day of week for weekly backups (0 = Sunday, 6 = Saturday)"),
    maxRetention: z
      .number()
      .int()
      .refine((n) => n === 0 || (n >= 1 && n <= 30), {
        message: "Max backups must be between 1 and 30, or 0 for unlimited",
      })
      .optional()
      .describe("Maximum number of backups to keep (0 = unlimited, 1-30 otherwise)"),
  })
  .meta({
    description: "Partial update to the automated backup schedule",
  });

// ─── Account inputs ────────────────────────────────────────────

export const UpdateNameInput = z.object({
  name: z.string().min(1).max(100).describe("New display name"),
});

export const UploadAvatarInput = z
  .file()
  .mime(["image/jpeg", "image/png", "image/webp", "image/gif"])
  .max(2 * 1024 * 1024, "File too large (max 2MB)");

export const UploadAvatarOutput = z.object({
  imageUrl: z.string().describe("URL of the uploaded avatar image"),
});

// ─── Backup inputs ─────────────────────────────────────────────

export const RestoreBackupInput = z.file().max(100 * 1024 * 1024, "File too large (max 100 MB)");

// ═══════════════════════════════════════════════════════════════
// Output schemas
// ═══════════════════════════════════════════════════════════════

// ─── Shared primitives ─────────────────────────────────────────

const mediaType = z.enum(["movie", "tv"]).describe("Media type");

export const ColorPaletteSchema = z
  .object({
    vibrant: z.string().nullable(),
    darkVibrant: z.string().nullable(),
    lightVibrant: z.string().nullable(),
    muted: z.string().nullable(),
    darkMuted: z.string().nullable(),
    lightMuted: z.string().nullable(),
  })
  .meta({
    description: "Extracted color palette from the title poster image (CSS hex values)",
  });

export const EpisodeSchema = z
  .object({
    id: z.string().describe("Episode ID"),
    episodeNumber: z.number().describe("Episode number within the season"),
    name: z.string().nullable().describe("Episode title"),
    overview: z.string().nullable().describe("Episode plot summary"),
    stillPath: z.string().nullable().describe("Episode still image path"),
    stillThumbHash: z
      .string()
      .nullable()
      .describe("ThumbHash blur placeholder for the still image"),
    airDate: z.string().nullable().describe("Original air date (ISO 8601)"),
    runtimeMinutes: z.number().nullable().describe("Episode runtime in minutes"),
  })
  .meta({ id: "Episode", description: "A single TV episode" });

export const SeasonSchema = z
  .object({
    id: z.string().describe("Season ID"),
    seasonNumber: z.number().describe("Season number (0 for specials)"),
    name: z.string().nullable().describe("Season name"),
    episodes: z.array(EpisodeSchema).describe("Episodes in this season"),
  })
  .meta({ id: "Season", description: "A TV season with its episodes" });

export const AvailabilityOfferSchema = z
  .object({
    platformId: z.string().describe("Platform ID"),
    providerName: z.string().describe("Display name (e.g. Netflix, Hulu)"),
    logoPath: z.string().nullable().describe("Provider logo image path"),
    offerType: z.string().describe("Offer category: stream or purchase"),
    watchUrl: z.string().nullable().describe("Direct link to watch on this provider"),
    isUserSubscribed: z.boolean().describe("Whether the user subscribes to this platform"),
  })
  .meta({ description: "A streaming availability offer from a provider" });

export const PlatformSchema = z
  .object({
    id: z.string().describe("Platform ID"),
    name: z.string().describe("Display name"),
    tmdbProviderIds: z.array(z.number()).describe("TMDB provider IDs mapped to this platform"),
    logoPath: z.string().nullable().describe("Logo image path"),
    isSubscription: z
      .boolean()
      .describe("True for subscription services, false for purchase/rental stores"),
  })
  .meta({ description: "A streaming platform" });

export type Platform = z.infer<typeof PlatformSchema>;

export const PlatformsListOutput = z.object({
  platforms: z.array(PlatformSchema),
});

export const UserPlatformsOutput = z.object({
  platformIds: z.array(z.string()),
});

export const UpdateUserPlatformsInput = z.object({
  platformIds: z.array(z.string()).max(500).describe("List of platform IDs the user subscribes to"),
});

export const CastMemberSchema = z
  .object({
    id: z.string().describe("Credit ID"),
    personId: z.string().describe("Internal person ID"),
    name: z.string().describe("Person's name"),
    character: z.string().nullable().describe("Character name (for acting credits)"),
    department: z.string().describe("Department (e.g. Acting, Directing)"),
    job: z.string().nullable().describe("Job title (for crew credits)"),
    displayOrder: z.number().describe("Sort order in the credits list"),
    episodeCount: z.number().nullable().describe("Number of episodes (TV only)"),
    profilePath: z.string().nullable().describe("Profile photo image path"),
    profileThumbHash: z
      .string()
      .nullable()
      .describe("ThumbHash blur placeholder for the profile photo"),
    tmdbId: z.number().describe("TMDB person ID"),
  })
  .meta({ id: "CastMember", description: "A cast or crew member credit" });

export const ResolvedTitleSchema = z
  .object({
    id: z.string().describe("Internal UUIDv7 identifier"),
    tmdbId: z.number().describe("TMDB numeric ID"),
    type: mediaType,
    title: z.string().describe("Display title (localized)"),
    originalTitle: z.string().nullable().describe("Original language title"),
    overview: z.string().nullable().describe("Plot synopsis"),
    releaseDate: z.string().nullable().describe("Theatrical release date (movies, ISO 8601)"),
    firstAirDate: z.string().nullable().describe("First air date (TV shows, ISO 8601)"),
    posterPath: z.string().nullable().describe("Poster image path"),
    posterThumbHash: z.string().nullable().describe("ThumbHash blur placeholder for the poster"),
    backdropPath: z.string().nullable().describe("Backdrop image path"),
    backdropThumbHash: z
      .string()
      .nullable()
      .describe("ThumbHash blur placeholder for the backdrop"),
    popularity: z.number().nullable().describe("TMDB popularity score"),
    voteAverage: z.number().nullable().describe("Average user rating (0-10)"),
    voteCount: z.number().nullable().describe("Total number of votes"),
    status: z.string().nullable().describe("Production status (e.g. Released, Returning Series)"),
    contentRating: z.string().nullable().describe("Content rating (e.g. PG-13, TV-MA)"),
    imdbId: z.string().nullable().describe("IMDb title ID (e.g. tt0137523)"),
    tvdbId: z.number().nullable().describe("TVDB ID (TV shows only)"),
    originalLanguage: z.string().nullable().describe("Original language ISO 639-1 code (e.g. en)"),
    runtimeMinutes: z.number().nullable().describe("Runtime in minutes (movies only)"),
    colorPalette: ColorPaletteSchema.nullable(),
    trailerVideoKey: z.string().nullable().describe("YouTube video key for the trailer"),
    genres: z.array(z.string()).describe("Genre names"),
  })
  .meta({ id: "Title", description: "A fully resolved movie or TV show from TMDB" });

export const PersonSchema = z
  .object({
    id: z.string().describe("Internal UUIDv7 identifier"),
    tmdbId: z.number().describe("TMDB person ID"),
    name: z.string().describe("Full name"),
    biography: z.string().nullable().describe("Biography text"),
    birthday: z.string().nullable().describe("Date of birth (ISO 8601)"),
    deathday: z.string().nullable().describe("Date of death (ISO 8601)"),
    placeOfBirth: z.string().nullable().describe("Place of birth"),
    profilePath: z.string().nullable().describe("Profile photo image path"),
    profileThumbHash: z
      .string()
      .nullable()
      .describe("ThumbHash blur placeholder for the profile photo"),
    knownForDepartment: z
      .string()
      .nullable()
      .describe("Primary department (e.g. Acting, Directing)"),
    imdbId: z.string().nullable().describe("IMDb person ID (e.g. nm0000123)"),
  })
  .meta({ id: "Person", description: "A person (actor, director, crew member) from TMDB" });

export const PersonCreditSchema = z
  .object({
    titleId: z.string().describe("Internal title ID"),
    tmdbId: z.number().describe("TMDB title ID"),
    type: mediaType,
    title: z.string().describe("Title name"),
    posterPath: z.string().nullable().describe("Poster image path"),
    posterThumbHash: z.string().nullable().describe("ThumbHash blur placeholder for the poster"),
    releaseDate: z.string().nullable().describe("Release date (ISO 8601)"),
    firstAirDate: z.string().nullable().describe("First air date (ISO 8601)"),
    voteAverage: z.number().nullable().describe("Average rating (0-10)"),
    character: z.string().nullable().describe("Character name (for acting credits)"),
    department: z.string().describe("Department (e.g. Acting, Directing)"),
    job: z.string().nullable().describe("Job title (for crew credits)"),
  })
  .meta({ id: "PersonCredit", description: "A person's credit in a movie or TV show" });

/** Reusable TMDB browse result (trending / popular / discover items) */
export const TmdbBrowseItem = z
  .object({
    id: z.string().describe("Internal title ID"),
    tmdbId: z.number().describe("TMDB numeric ID"),
    type: mediaType,
    title: z.string().describe("Display title"),
    posterPath: z.string().nullable().describe("Poster image path"),
    posterThumbHash: z.string().nullable().describe("ThumbHash blur placeholder for the poster"),
    releaseDate: z.string().nullable().describe("Release date (ISO 8601)"),
    firstAirDate: z.string().nullable().describe("First air date (ISO 8601)"),
    voteAverage: z.number().nullable().describe("Average rating (0-10)"),
  })
  .meta({
    id: "BrowseItem",
    description: "A TMDB title card used in browse/trending/popular lists",
  });

/** Recommendation item (shared by title and dashboard recommendations) */
export const RecommendationItemSchema = z
  .object({
    id: z.string().describe("Internal title ID"),
    tmdbId: z.number().describe("TMDB numeric ID"),
    type: mediaType,
    title: z.string().describe("Display title"),
    posterPath: z.string().nullable().describe("Poster image path"),
    posterThumbHash: z.string().nullable().describe("ThumbHash blur placeholder for the poster"),
    releaseDate: z.string().nullable().describe("Release date (ISO 8601)"),
    firstAirDate: z.string().nullable().describe("First air date (ISO 8601)"),
    voteAverage: z.number().nullable().describe("Average rating (0-10)"),
  })
  .meta({ id: "Recommendation", description: "A recommended title" });

const displayStatusEnum = z.enum(["in_watchlist", "watching", "caught_up", "completed"]);

const userStatusMap = z
  .record(z.string(), displayStatusEnum)
  .describe("Map of title ID to the user's display status");
const episodeProgressMap = z
  .record(z.string(), z.object({ watched: z.number(), total: z.number() }))
  .describe("Map of title ID to episode watch progress");

/** Standard browse response shape (popular, discover) */
const BrowseOutput = z
  .object({
    items: z.array(TmdbBrowseItem),
    userStatuses: userStatusMap,
    episodeProgress: episodeProgressMap,
  })
  .merge(PaginationMeta)
  .meta({
    description: "Browse results with user tracking statuses and episode progress",
  });

// ─── Title outputs ─────────────────────────────────────────────

export const TitleDetailOutput = z
  .object({
    title: ResolvedTitleSchema,
    seasons: z.array(SeasonSchema).describe("TV seasons (empty for movies)"),
    availability: z.array(AvailabilityOfferSchema).describe("Streaming availability offers"),
    cast: z.array(CastMemberSchema).describe("Cast and crew credits"),
  })
  .meta({
    description: "Full title details with seasons, cast, and streaming availability",
  });

export const UserInfoOutput = z
  .object({
    status: displayStatusEnum
      .nullable()
      .describe("User's display status, or null if not in library"),
    rating: z.number().nullable().describe("User's star rating (0-5), or null if unrated"),
    episodeWatches: z.array(z.string()).describe("IDs of episodes the user has watched"),
  })
  .meta({
    description: "The current user's tracking info for a title",
  });

export const TitleRecommendationsOutput = z
  .object({
    recommendations: z.array(RecommendationItemSchema),
    userStatuses: userStatusMap,
  })
  .meta({
    description: "Recommended titles with the user's statuses",
  });

// ─── People outputs ────────────────────────────────────────────

export const PersonDetailOutput = z
  .object({
    person: PersonSchema,
    filmography: z.array(PersonCreditSchema).describe("Credits for this person (paginated)"),
    userStatuses: userStatusMap,
  })
  .merge(PaginationMeta)
  .meta({
    description: "Person profile with paginated filmography and user's statuses for their titles",
  });

// ─── Dashboard outputs ─────────────────────────────────────────

export const LibraryStatsOutput = z
  .object({
    size: z.number().describe("Total titles in the user's library"),
    completed: z.number().describe("Total titles with completed status"),
  })
  .meta({ description: "Aggregate library statistics" });

const SharedWithField = z
  .array(PersonSummarySchema)
  .nullable()
  .describe("Other group members who follow the title if it is shared with your group, else null");

export const ContinueWatchingOutput = z
  .object({
    items: z.array(
      z
        .object({
          title: z.object({
            id: z.string().describe("Title ID"),
            title: z.string().describe("Display title"),
            backdropPath: z.string().nullable().describe("Backdrop image path"),
            backdropThumbHash: z
              .string()
              .nullable()
              .describe("ThumbHash blur placeholder for the backdrop"),
          }),
          nextEpisode: z
            .object({
              id: z.string().describe("Episode ID"),
              seasonNumber: z.number().describe("Season number"),
              episodeNumber: z.number().describe("Episode number"),
              name: z.string().nullable().describe("Episode title"),
              stillPath: z.string().nullable().describe("Episode still image path"),
              stillThumbHash: z
                .string()
                .nullable()
                .describe("ThumbHash blur placeholder for the still"),
            })
            .nullable()
            .describe("Next unwatched episode, or null if all caught up"),
          totalEpisodes: z.number().describe("Total episodes across all seasons"),
          watchedEpisodes: z.number().describe("Episodes the user has watched"),
          sharedWith: SharedWithField,
        })
        .meta({ description: "An in-progress show with watch progress" }),
    ),
  })
  .meta({
    description: "TV shows the user is currently watching with next episode info",
  });

// ─── Library (filtered) ───────────────────────────────────────

export const LibraryFilterInput = z
  .object({
    search: z.string().max(200).optional().describe("Search within library by title name"),
    statuses: z
      .array(displayStatusEnum)
      .optional()
      .describe("Filter by display statuses (multi-select)"),
    type: z.enum(["movie", "tv"]).optional().describe("Filter by media type"),
    genreId: z.number().int().optional().describe("Filter by TMDB genre ID"),
    ratingMin: z.number().int().min(1).max(5).optional().describe("Minimum user star rating"),
    ratingMax: z.number().int().min(1).max(5).optional().describe("Maximum user star rating"),
    yearMin: z.number().int().min(1900).max(2100).optional().describe("Minimum release year"),
    yearMax: z.number().int().min(1900).max(2100).optional().describe("Maximum release year"),
    contentRating: z.string().optional().describe("Content rating filter (e.g. PG-13, TV-MA)"),
    onMyServices: z
      .boolean()
      .optional()
      .describe("Only show titles available on the user's streaming services"),
    shared: z.boolean().optional().describe("Only show titles shared with your group"),
  })
  .meta({ description: "Filters for the library" });

export const LibraryListInput = LibraryFilterInput.extend({
  sortBy: z
    .enum([
      "title",
      "added_at",
      "release_date",
      "popularity",
      "user_rating",
      "vote_average",
      "last_watched",
    ])
    .default("added_at")
    .describe("Sort field"),
  sortDirection: z.enum(["asc", "desc"]).default("desc").describe("Sort direction"),
})
  .merge(PaginatedInput)
  .meta({ description: "Filters, sorting, and pagination for the library" });

export const ShareLibraryInput = z.object({
  groupId: z.string().min(1).describe("Group ID"),
  share: z.boolean().describe("True to share the matching titles, false to stop sharing them"),
  filters: LibraryFilterInput.describe(
    "Which titles of your library to change, with the same filters as the library list",
  ),
});

export const ShareLibraryOutput = z.object({
  matched: z.number().describe("Library titles matching the filters"),
  changed: z.number().describe("Titles that were newly shared or unshared"),
});

export const LibraryListOutput = z
  .object({
    items: z.array(
      z
        .object({
          id: z.string().describe("Title ID"),
          tmdbId: z.number().describe("TMDB numeric ID"),
          type: mediaType,
          title: z.string().describe("Display title"),
          posterPath: z.string().nullable().describe("Poster image path"),
          posterThumbHash: z
            .string()
            .nullable()
            .describe("ThumbHash blur placeholder for the poster"),
          releaseDate: z.string().nullable().describe("Release date (ISO 8601)"),
          firstAirDate: z.string().nullable().describe("First air date (ISO 8601)"),
          voteAverage: z.number().nullable().describe("Average rating (0-10)"),
          userStatus: displayStatusEnum.nullable().describe("User's display status"),
          userRating: z.number().nullable().describe("User's star rating (1-5), or null"),
          sharedWith: SharedWithField,
        })
        .meta({ description: "A library item with user status and rating" }),
    ),
  })
  .merge(PaginationMeta)
  .meta({ description: "Filtered and sorted library titles" });

export const LibraryGenresOutput = z
  .object({
    genres: z
      .array(z.object({ id: z.number(), name: z.string() }))
      .describe("Genres present in the user's library"),
  })
  .meta({ description: "Genres that exist in the user's library" });

export const DiscoverRecommendationsOutput = z
  .object({
    items: z.array(RecommendationItemSchema),
  })
  .meta({
    description: "Personalized title recommendations based on the user's library",
  });

// ─── Upcoming outputs ─────────────────────────────────────────

export const UpcomingInput = z
  .object({
    days: z
      .number()
      .int()
      .min(1)
      .max(90)
      .default(90)
      .describe("How many days ahead (upcoming) or back (recent) to look"),
    direction: z
      .enum(["upcoming", "recent"])
      .default("upcoming")
      .describe(
        '"upcoming": the next `days` days. "recent": unwatched TV episodes that aired in the past `days` days (excluding today), newest first',
      ),
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum items per page"),
    cursor: z.string().optional().describe("Pagination cursor"),
    mediaType: z
      .enum(["movie", "tv"])
      .optional()
      .describe("Filter to only movies or only TV episodes"),
    statusFilter: z
      .array(z.enum(["watching", "watchlist"]))
      .optional()
      .describe("Filter by user tracking status"),
  })
  .meta({ description: "Filters for the upcoming feed" });

export const UpcomingItemSchema = z
  .object({
    episodeId: z
      .string()
      .nullable()
      .describe("Episode ID (TV only, null for movies and collapsed batches)"),
    titleId: z.string().describe("Internal title ID"),
    titleName: z.string().describe("Display title"),
    titleType: z.enum(["movie", "tv"]).describe("Media type"),
    posterPath: z.string().nullable().describe("Poster image path"),
    posterThumbHash: z.string().nullable().describe("ThumbHash blur placeholder"),
    backdropPath: z.string().nullable().describe("Backdrop image path"),
    backdropThumbHash: z.string().nullable().describe("ThumbHash blur placeholder for backdrop"),
    seasonNumber: z.number().nullable().describe("Season number (TV only)"),
    episodeNumber: z.number().nullable().describe("Episode number (TV only)"),
    episodeName: z.string().nullable().describe("Episode title (TV only)"),
    episodeCount: z
      .number()
      .describe("Number of episodes (1 for single, >1 for collapsed batch drops)"),
    date: z.string().describe("Air date or release date (YYYY-MM-DD)"),
    userStatus: displayStatusEnum.describe("User's display status"),
    isNewSeason: z.boolean().describe("Whether this is a new season for a completed show"),
    streamingProvider: z
      .object({
        platformId: z.string(),
        providerName: z.string(),
        logoPath: z.string().nullable(),
      })
      .nullable()
      .describe("Primary streaming provider, or null"),
  })
  .meta({ description: "An upcoming episode or movie release" });

export const UpcomingOutput = z
  .object({
    items: z.array(UpcomingItemSchema),
    nextCursor: z
      .string()
      .nullable()
      .describe("Cursor for the next page, or null if no more items"),
  })
  .meta({ description: "Upcoming episodes and movie releases for tracked titles" });

// ─── Explore outputs ───────────────────────────────────────────

export const TrendingOutput = z
  .object({
    items: z.array(TmdbBrowseItem).describe("Trending titles"),
    hero: z
      .object({
        id: z.string().describe("Internal title ID"),
        tmdbId: z.number().describe("TMDB numeric ID"),
        type: mediaType,
        title: z.string().describe("Display title"),
        overview: z.string().describe("Plot synopsis"),
        backdropPath: z.string().nullable().describe("Backdrop image path"),
        voteAverage: z.number().describe("Average rating (0-10)"),
      })
      .nullable()
      .describe("Featured hero title for the spotlight banner"),
    userStatuses: userStatusMap,
    episodeProgress: episodeProgressMap,
  })
  .merge(PaginationMeta)
  .meta({
    description: "Trending titles with hero spotlight and user statuses",
  });

export const PopularOutput = BrowseOutput;

export const GenresOutput = z
  .object({
    genres: z.array(
      z.object({
        id: z.number().describe("TMDB genre ID"),
        name: z.string().describe("Genre display name"),
      }),
    ),
  })
  .meta({ description: "Available genres for filtering" });

// ─── Search output ─────────────────────────────────────────────

export const SearchOutput = z
  .object({
    results: z.array(
      z
        .object({
          id: z
            .string()
            .optional()
            .describe("Internal title ID (present for movie/tv results, absent for people)"),
          tmdbId: z.number().describe("TMDB numeric ID"),
          type: z.enum(["movie", "tv", "person"]).describe("Result type"),
          title: z.string().describe("Title or person name"),
          overview: z.string().nullable().describe("Plot summary or null for people"),
          posterPath: z.string().nullable().describe("Poster image path (movies/TV)"),
          profilePath: z.string().nullable().describe("Profile photo path (people)"),
          releaseDate: z.string().nullable().describe("Release date (ISO 8601)"),
          popularity: z.number().nullable().describe("TMDB popularity score"),
          voteAverage: z.number().nullable().describe("Average rating (0-10)"),
          knownForDepartment: z.string().nullable().describe("Primary department (people only)"),
          knownFor: z
            .array(z.string())
            .nullable()
            .describe("Notable works (people only, up to 3 titles)"),
        })
        .meta({ description: "A search result (movie, TV show, or person)" }),
    ),
  })
  .merge(PaginationMeta)
  .meta({ description: "Search results from TMDB" });

// ─── Discover output ───────────────────────────────────────────

export const DiscoverOutput = BrowseOutput;

// ─── Watch history output ──────────────────────────────────────

export const HistoryBucketSchema = z
  .object({
    bucket: z.string().describe("Time period label (e.g. date or week)"),
    count: z.number().describe("Number of watches in this bucket"),
  })
  .meta({ description: "A single time-bucketed watch count" });

export const WatchHistoryOutput = z
  .object({
    count: z.number().describe("Total watches in the selected period"),
    history: z.array(HistoryBucketSchema).describe("Watch counts bucketed by time period"),
  })
  .meta({ description: "Watch history with time-bucketed counts" });

// ─── System status output ──────────────────────────────────────

export const JobSchema = z
  .object({
    jobName: z.string().describe("Cron job identifier"),
    cronPattern: z.string().nullable().describe("Cron expression (e.g. 0 2 * * *)"),
    nextRunAt: z.string().nullable().describe("Next scheduled run (ISO 8601)"),
    lastRunAt: z.string().nullable().describe("Last run start time (ISO 8601)"),
    lastDurationMs: z.number().nullable().describe("Duration of last run in milliseconds"),
    lastStatus: z
      .enum(["running", "success", "error"])
      .nullable()
      .describe("Outcome of the last run"),
    lastError: z.string().nullable().describe("Error message from the last failed run"),
    isCurrentlyRunning: z.boolean().describe("Whether the job is currently executing"),
    disabled: z.boolean().describe("Whether the job is disabled"),
  })
  .meta({ id: "Job", description: "Status of a background cron job" });

export const SystemHealthSchema = z
  .object({
    database: z
      .object({
        dbSizeBytes: z.number().describe("SQLite database file size"),
        walSizeBytes: z.number().describe("WAL file size"),
        titleCount: z.number().describe("Total titles in database"),
        episodeCount: z.number().describe("Total episodes in database"),
        userCount: z.number().describe("Total registered users"),
      })
      .meta({ description: "Database size and record counts" }),
    tmdb: z
      .object({
        connected: z.boolean().describe("Whether TMDB API is reachable"),
        tokenValid: z.boolean().describe("Whether the API token is valid"),
        tokenConfigured: z.boolean().describe("Whether a token is set"),
        responseTimeMs: z.number().nullable().describe("TMDB API response time in milliseconds"),
        error: z.string().nullable().describe("Error message if connectivity check failed"),
      })
      .meta({ description: "TMDB API connectivity status" }),
    jobs: z.array(JobSchema).describe("Status of all cron jobs"),
    imageCache: z
      .object({
        enabled: z.boolean().describe("Whether image caching is enabled"),
        totalSizeBytes: z.number().describe("Total cache size on disk"),
        imageCount: z.number().describe("Total cached images"),
        categories: z
          .record(
            z.string(),
            z.object({
              count: z.number().describe("Images in this category"),
              sizeBytes: z.number().describe("Category size on disk"),
            }),
          )
          .describe("Breakdown by image category (posters, backdrops, etc.)"),
      })
      .meta({ description: "Image cache statistics" }),
    backups: z
      .object({
        lastBackupAt: z.string().nullable().describe("Last backup timestamp (ISO 8601)"),
        lastBackupAgeHours: z.number().nullable().describe("Hours since the last backup"),
        backupCount: z.number().describe("Total backup files"),
        totalSizeBytes: z.number().describe("Total size of all backups"),
      })
      .meta({ description: "Backup status and size information" }),
    environment: z
      .object({
        dataDir: z.string().describe("Configured data directory path"),
        dataDirWritable: z.boolean().describe("Whether the data directory is writable"),
        envVars: z
          .array(
            z.object({
              name: z.string().describe("Environment variable name"),
              value: z.string().nullable().describe("Current value (sensitive values are masked)"),
            }),
          )
          .describe("Relevant environment variable statuses"),
      })
      .meta({ description: "Server environment information" }),
    checkedAt: z.string().describe("When this health check was performed (ISO 8601)"),
  })
  .meta({
    id: "SystemHealth",
    description:
      "Comprehensive system health report covering database, TMDB, jobs, cache, backups, and environment",
  });

export const SystemStatusOutput = z
  .object({
    publicApiUrl: z.string().describe("Base URL of the centralized public API"),
  })
  .meta({
    description: "Internal system configuration for authenticated clients",
  });

export const SystemHealthOutput = SystemHealthSchema;

// ─── Integration outputs ───────────────────────────────────────

export const IntegrationSchema = z
  .object({
    id: z.string().describe("Integration ID"),
    provider: z.string().describe("Provider name (plex, jellyfin, etc.)"),
    type: z
      .enum(["webhook", "list"])
      .describe("Integration type: webhook (Plex/Jellyfin/Emby) or list (Sonarr/Radarr)"),
    token: z.string().describe("Webhook authentication token"),
    enabled: z.boolean().describe("Whether the integration is active"),
    lastEventAt: z.string().nullable().describe("Last received event timestamp (ISO 8601)"),
    createdAt: z.string().describe("When the integration was created (ISO 8601)"),
  })
  .meta({ id: "Integration", description: "A media server integration configuration" });

export const IntegrationEventSchema = z
  .object({
    id: z.string().describe("Event ID"),
    eventType: z.string().nullable().describe("Webhook event type"),
    mediaType: z.string().nullable().describe("Media type from the event"),
    mediaTitle: z.string().nullable().describe("Title from the event"),
    status: z.enum(["success", "ignored", "error"]).describe("Event processing outcome"),
    receivedAt: z.string().describe("When the event was received (ISO 8601)"),
  })
  .meta({ id: "IntegrationEvent", description: "A webhook or sync event from a media server" });

export const IntegrationsListOutput = z
  .object({
    integrations: z.array(
      IntegrationSchema.extend({
        recentEvents: z
          .array(IntegrationEventSchema)
          .describe("Last 10 events for this integration"),
      }),
    ),
  })
  .meta({
    description: "All integrations with their recent events",
  });

export const IntegrationOutput = IntegrationSchema;

// ─── Admin outputs ─────────────────────────────────────────────

export const BackupSchema = z
  .object({
    filename: z.string().describe("Backup filename on disk"),
    sizeBytes: z.number().describe("Backup file size in bytes"),
    createdAt: z.string().describe("When the backup was created (ISO 8601)"),
    source: z
      .enum(["manual", "scheduled", "pre-restore", "pre-migration"])
      .describe(
        "How the backup was created: manual, scheduled, automatic pre-restore, or automatic pre-migration",
      ),
  })
  .meta({ id: "Backup", description: "A database backup file" });

export const BackupsListOutput = z
  .object({
    backups: z.array(BackupSchema),
  })
  .meta({ description: "All available database backups" });

export const BackupCreateOutput = BackupSchema;

export const BackupScheduleOutput = z
  .object({
    enabled: z.boolean().describe("Whether scheduled backups are enabled"),
    maxRetention: z.number().describe("Maximum backups to keep (0 = unlimited)"),
    frequency: backupFrequency,
    time: z.string().describe("Scheduled time (HH:MM, 24-hour format)"),
    dayOfWeek: z.number().describe("Day of week for weekly backups (0 = Sunday)"),
    nextRunAt: z
      .string()
      .nullable()
      .describe("When the next scheduled backup will run (ISO 8601), or null when disabled"),
    timeZone: z.string().describe("IANA time zone the schedule's times are in (the server's)"),
  })
  .meta({ description: "Automated backup schedule configuration" });

export const TriggerJobOutput = z.object({
  ok: z.literal(true).describe("Always true on success"),
});

export const PurgeMetadataCacheOutput = z
  .object({
    deletedTitles: z.number().describe("Number of un-enriched stub titles deleted"),
    deletedPersons: z.number().describe("Number of orphaned person records deleted"),
  })
  .meta({
    description: "Result of purging un-enriched metadata from the database",
  });

export const PurgeImageCacheOutput = z
  .object({
    deletedFiles: z.number().describe("Number of image files deleted from disk"),
    freedBytes: z.number().describe("Total bytes freed from disk"),
  })
  .meta({ description: "Result of purging the image cache from disk" });

// ─── System outputs ───────────────────────────────────────────

export const PublicInfoOutput = z
  .object({
    instanceId: z.string().describe("Unique instance identifier"),
    tmdbConfigured: z.boolean().describe("Whether TMDB API is configured"),
    userCount: z.number().describe("Number of registered users"),
    registrationOpen: z.boolean().describe("Whether new user registration is open"),
    posterUrls: z.array(z.string()).describe("Poster image URLs for the login screen collage"),
    oidcEnabled: z.boolean().describe("Whether OIDC/SSO login is available"),
    oidcProviderName: z
      .string()
      .nullable()
      .describe("Display name of the OIDC provider (e.g. Authelia, Keycloak)"),
    passwordLoginDisabled: z.boolean().describe("Whether password-based login is disabled"),
  })
  .meta({
    description: "Public instance information and authentication configuration",
  });

// ─── Imports ──────────────────────────────────────────────────

export const ImportSourceEnum = z
  .enum(["trakt", "simkl", "letterboxd", "sofa"])
  .describe("Service to import from");

export const ImportMovieSchema = z.object({
  tmdbId: z.number().optional(),
  imdbId: z.string().optional(),
  title: z.string(),
  year: z.number().optional(),
  watchedAt: z.string().datetime({ offset: true }).optional().describe("ISO 8601 timestamp"),
  watchedOn: z.string().date().optional().describe("YYYY-MM-DD date-only"),
});

export const ImportEpisodeSchema = z.object({
  showTmdbId: z.number().optional(),
  imdbId: z.string().optional(),
  tvdbId: z.number().optional(),
  showTitle: z.string().optional(),
  year: z.number().optional(),
  seasonNumber: z.number().int().min(0),
  episodeNumber: z.number().int().min(1),
  watchedAt: z.string().datetime({ offset: true }).optional(),
  watchedOn: z.string().date().optional(),
});

export const TitleStatusEnum = z.enum(["watchlist", "in_progress", "completed"]);

export const ImportWatchlistItemSchema = z.object({
  tmdbId: z.number().optional(),
  imdbId: z.string().optional(),
  tvdbId: z.number().optional(),
  title: z.string(),
  year: z.number().optional(),
  type: z.enum(["movie", "tv"]),
  status: TitleStatusEnum.optional().describe("Library status (default: watchlist)"),
  addedAt: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe("When the item was added to library"),
});

export const ImportRatingSchema = z.object({
  tmdbId: z.number().optional(),
  imdbId: z.string().optional(),
  tvdbId: z.number().optional(),
  title: z.string(),
  year: z.number().optional(),
  type: z.enum(["movie", "tv"]),
  rating: z.number().int().min(1).max(5).describe("Sofa 1-5 star rating"),
  ratedAt: z.string().datetime({ offset: true }).optional(),
  ratedOn: z.string().date().optional(),
});

export const NormalizedImportSchema = z.object({
  source: ImportSourceEnum,
  movies: z.array(ImportMovieSchema).max(50_000),
  episodes: z.array(ImportEpisodeSchema).max(50_000),
  watchlist: z.array(ImportWatchlistItemSchema).max(50_000),
  ratings: z.array(ImportRatingSchema).max(50_000),
});

export const ImportOptionsSchema = z.object({
  importWatches: z.boolean().describe("Import movie and episode watch history"),
  importWatchlist: z.boolean().describe("Import watchlist items"),
  importRatings: z.boolean().describe("Import ratings"),
});

export const ImportResultSchema = z.object({
  imported: z.number().describe("Items successfully imported"),
  skipped: z.number().describe("Items skipped (already exist)"),
  failed: z.number().describe("Items that failed to import"),
  errors: z.array(z.string()).describe("Error messages for failed items"),
  warnings: z.array(z.string()).describe("Non-fatal warnings"),
});

export const ImportPreviewSchema = z.object({
  data: NormalizedImportSchema,
  warnings: z.array(z.string()),
  stats: z.object({
    movies: z.number(),
    episodes: z.number(),
    watchlist: z.number(),
    ratings: z.number(),
  }),
  diagnostics: z
    .object({
      unresolved: z.number(),
      unsupported: z.number(),
    })
    .optional(),
  blockingErrors: z.array(z.string()).optional(),
});

export const ParseFileInput = z.object({
  source: ImportSourceEnum,
  file: z.file().max(100 * 1024 * 1024, "File too large (max 100 MB)"),
});

export const ParsePayloadInput = z.object({
  source: z.enum(["trakt", "simkl"]).describe("OAuth import provider"),
  rawPayload: z.unknown().describe("Raw aggregated API response from the OAuth proxy"),
});

export const ImportJobStatusEnum = z.enum(["pending", "running", "success", "error", "cancelled"]);

export const ImportJobSchema = z.object({
  id: z.string(),
  source: ImportSourceEnum,
  status: ImportJobStatusEnum,
  totalItems: z.number(),
  processedItems: z.number(),
  importedCount: z.number(),
  skippedCount: z.number(),
  failedCount: z.number(),
  currentMessage: z.string().nullable(),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const CreateImportJobInput = z.object({
  data: NormalizedImportSchema,
  options: ImportOptionsSchema,
});

export const ImportJobEvent = z.object({
  type: z.enum(["progress", "complete", "timeout"]),
  job: ImportJobSchema,
});

// ─── Sofa Export ─────────────────────────────────────────────

const SofaLibraryItemSchema = z.object({
  tmdbId: z.number(),
  title: z.string(),
  year: z.number().optional(),
  type: z.enum(["movie", "tv"]),
  status: TitleStatusEnum,
  addedAt: z.string().datetime({ offset: true }),
});

const SofaMovieWatchSchema = z.object({
  tmdbId: z.number(),
  title: z.string(),
  year: z.number().optional(),
  watchedAt: z.string().datetime({ offset: true }),
});

const SofaEpisodeWatchSchema = z.object({
  showTmdbId: z.number(),
  showTitle: z.string(),
  showYear: z.number().optional(),
  seasonNumber: z.number().int().min(0),
  episodeNumber: z.number().int().min(1),
  episodeName: z.string().optional(),
  watchedAt: z.string().datetime({ offset: true }),
});

const SofaRatingSchema = z.object({
  tmdbId: z.number(),
  title: z.string(),
  year: z.number().optional(),
  type: z.enum(["movie", "tv"]),
  rating: z.number().int().min(1).max(5),
  ratedAt: z.string().datetime({ offset: true }),
});

export const SofaExportSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().datetime({ offset: true }),
  user: z.object({ name: z.string(), email: z.string() }),
  library: z.array(SofaLibraryItemSchema).max(50_000),
  movieWatches: z.array(SofaMovieWatchSchema).max(50_000),
  episodeWatches: z.array(SofaEpisodeWatchSchema).max(50_000),
  ratings: z.array(SofaRatingSchema).max(50_000),
});

export type SofaExport = z.infer<typeof SofaExportSchema>;

// ═══════════════════════════════════════════════════════════════
// Inferred types — use these instead of hand-written interfaces
// ═══════════════════════════════════════════════════════════════

export type AvailabilityOffer = z.infer<typeof AvailabilityOfferSchema>;
export type BackupFrequency = z.infer<typeof backupFrequency>;
export type BackupInfo = z.infer<typeof BackupSchema>;
export type CastMember = z.infer<typeof CastMemberSchema>;
export type ColorPalette = z.infer<typeof ColorPaletteSchema>;
export type CronJobName = z.infer<typeof cronJobName>;
export type LibraryStats = z.infer<typeof LibraryStatsOutput>;
export type Episode = z.infer<typeof EpisodeSchema>;
export type HistoryBucket = z.infer<typeof HistoryBucketSchema>;
export type PersonCredit = z.infer<typeof PersonCreditSchema>;
export type RecommendationItem = z.infer<typeof RecommendationItemSchema>;
export type ResolvedPerson = z.infer<typeof PersonSchema>;
export type ResolvedTitle = z.infer<typeof ResolvedTitleSchema>;
export type Season = z.infer<typeof SeasonSchema>;
export type SystemHealthData = z.infer<typeof SystemHealthSchema>;
export type PaginationInfo = z.infer<typeof PaginationMeta>;
export type TimePeriod = z.infer<typeof WatchHistoryInput>["period"];
export type ImportJob = z.infer<typeof ImportJobSchema>;
export type NormalizedImport = z.infer<typeof NormalizedImportSchema>;
export type UpcomingItem = z.infer<typeof UpcomingItemSchema>;
export type AdminSettings = z.infer<typeof AdminSettingsOutput>;
export type WatchScopeType = z.infer<typeof WatchScope>;
export type GroupOutputType = z.infer<typeof GroupOutput>;
export type SharedTitleChoiceType = z.infer<typeof SharedTitleChoice>;
