import { findEpisodeBySeasonAndNumber, findSeasonByTitleAndNumber } from "@sofa/db/queries/title";
import {
  getRecentEpisodeWatch,
  getRecentMovieWatch,
  insertIntegrationEventTransaction,
} from "@sofa/db/queries/webhooks";
import { createLogger } from "@sofa/logger";
import { getTvDetails } from "@sofa/tmdb/client";

import { resolveMovieTmdbId, resolveShowTmdbId } from "./imports/resolve";
import { getOrFetchTitleByTmdbId, refreshTvChildren } from "./metadata";
import { logEpisodeWatch, logMovieWatch } from "./tracking";

const log = createLogger("webhooks");

const IMDB_GUID_PREFIX = "imdb://";
const TMDB_GUID_PREFIX = "tmdb://";
const TVDB_GUID_PREFIX = "tvdb://";

// ─── Types ──────────────────────────────────────────────────────────

export interface WebhookEvent {
  provider: "plex" | "jellyfin" | "emby" | "kodi";
  mediaType: "movie" | "episode";
  title: string;
  tmdbId?: number;
  imdbId?: string;
  tvdbId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  showTitle?: string;
  /** When the watch happened, if the sender queued it; defaults to when it's received. */
  watchedAt?: Date;
}

/** @internal */
export function toOptionalInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

// ─── Payload Parsers ────────────────────────────────────────────────

export function parsePlexPayload(formData: FormData): WebhookEvent | null {
  const raw = formData.get("payload");
  if (!raw || typeof raw !== "string") return null;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw);
  } catch {
    return null;
  }

  if (payload.event !== "media.scrobble") return null;

  // A server owner's webhook also fires for every shared user's plays. Plex sets `user: false`
  // on those events, so drop them. Payloads that omit `user` are still accepted.
  if (payload.user === false) return null;

  const metadata = payload.Metadata as Record<string, unknown> | undefined;
  if (!metadata) return null;

  const metaType = metadata.type as string;
  const isMovie = metaType === "movie";
  const isEpisode = metaType === "episode";
  if (!isMovie && !isEpisode) return null;

  // Extract external IDs from Guid array
  const guids = (metadata.Guid ?? metadata.guid) as { id: string }[] | undefined;
  let tmdbId: number | undefined;
  let imdbId: string | undefined;
  let tvdbId: string | undefined;

  if (Array.isArray(guids)) {
    for (const g of guids) {
      const id = g.id ?? "";
      if (id.startsWith(TMDB_GUID_PREFIX)) {
        // Plex episode TMDB GUIDs identify episodes, not series.
        if (isMovie) tmdbId = toOptionalInt(id.slice(TMDB_GUID_PREFIX.length));
      } else if (id.startsWith(IMDB_GUID_PREFIX)) {
        imdbId = id.slice(IMDB_GUID_PREFIX.length);
      } else if (id.startsWith(TVDB_GUID_PREFIX)) {
        tvdbId = id.slice(TVDB_GUID_PREFIX.length);
      }
    }
  }

  return {
    provider: "plex",
    mediaType: isMovie ? "movie" : "episode",
    title: (metadata.title ?? metadata.Title ?? "") as string,
    tmdbId,
    imdbId,
    tvdbId,
    seasonNumber: toOptionalInt(metadata.parentIndex),
    episodeNumber: toOptionalInt(metadata.index),
    showTitle: (metadata.grandparentTitle ?? metadata.parentTitle) as string | undefined,
  };
}

export function parseJellyfinPayload(body: Record<string, unknown>): WebhookEvent | null {
  const notifType = body.NotificationType as string | undefined;
  if (notifType !== "PlaybackStop") return null;
  if (body.PlayedToCompletion !== true) return null;

  const itemType = body.ItemType as string | undefined;
  const isMovie = itemType === "Movie";
  const isEpisode = itemType === "Episode";
  if (!isMovie && !isEpisode) return null;

  // Item-level TMDB ids on episode events identify the episode, not the series
  // (same as Plex, see #53) — rely on IMDb/TVDB/title to resolve the show.
  const tmdbId = isMovie ? toOptionalInt(body.Provider_tmdb) : undefined;

  return {
    provider: "jellyfin",
    mediaType: isMovie ? "movie" : "episode",
    title: (body.Name ?? "") as string,
    tmdbId,
    imdbId: (body.Provider_imdb as string) || undefined,
    tvdbId: (body.Provider_tvdb as string) || undefined,
    seasonNumber: toOptionalInt(body.SeasonNumber),
    episodeNumber: toOptionalInt(body.EpisodeNumber),
    showTitle: (body.SeriesName ?? body.ShowName) as string | undefined,
  };
}

export function parseEmbyPayload(body: Record<string, unknown>): WebhookEvent | null {
  // Emby sends "playback.stop" or "PlaybackStop" depending on webhook plugin version
  const event = body.Event as string | undefined;
  if (event !== "playback.stop" && event !== "PlaybackStop") return null;

  // Native Emby webhooks (4.7.9+) nest the flag under PlaybackInfo; older plugin
  // payloads put it at the top level. Accept either.
  const playbackInfo = body.PlaybackInfo as Record<string, unknown> | undefined;
  const playedToCompletion =
    body.PlayedToCompletion === true || playbackInfo?.PlayedToCompletion === true;
  if (!playedToCompletion) return null;

  const item = body.Item as Record<string, unknown> | undefined;
  if (!item) return null;

  const itemType = item.Type as string | undefined;
  const isMovie = itemType === "Movie";
  const isEpisode = itemType === "Episode";
  if (!isMovie && !isEpisode) return null;

  const providerIds = (item.ProviderIds ?? {}) as Record<string, string>;
  // Item-level TMDB ids on episode events identify the episode, not the series
  // (same as Plex, see #53) — rely on IMDb/TVDB/title to resolve the show.
  const tmdbId = isMovie ? toOptionalInt(providerIds.Tmdb) : undefined;

  return {
    provider: "emby",
    mediaType: isMovie ? "movie" : "episode",
    title: (item.Name ?? "") as string,
    tmdbId,
    imdbId: providerIds.Imdb || undefined,
    tvdbId: providerIds.Tvdb || undefined,
    seasonNumber: toOptionalInt(item.ParentIndexNumber),
    episodeNumber: toOptionalInt(item.IndexNumber),
    showTitle: (item.SeriesName ?? item.ShowName) as string | undefined,
  };
}

/**
 * Parses the JSON body sent by Sofa's own Kodi add-on (`apps/kodi`). The add-on only sends
 * `scrobble` once playback passes its watched threshold, so there's no completion flag to check.
 * For episodes, `ids` are the show's ids (the add-on looks them up from Kodi's library).
 */
export function parseKodiPayload(body: Record<string, unknown>): WebhookEvent | null {
  if (body.event !== "scrobble") return null;

  const mediaType = body.mediaType;
  if (mediaType !== "movie" && mediaType !== "episode") return null;

  const ids = (body.ids && typeof body.ids === "object" ? body.ids : {}) as Record<string, unknown>;
  const idString = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0
      ? value.trim()
      : typeof value === "number"
        ? String(value)
        : undefined;

  return {
    provider: "kodi",
    mediaType,
    title: typeof body.title === "string" ? body.title : "",
    tmdbId: toOptionalInt(ids.tmdb),
    imdbId: idString(ids.imdb),
    tvdbId: idString(ids.tvdb),
    seasonNumber: toOptionalInt(body.seasonNumber),
    episodeNumber: toOptionalInt(body.episodeNumber),
    showTitle: typeof body.showTitle === "string" ? body.showTitle : undefined,
    watchedAt: parseWatchedAt(body.watchedAt),
  };
}

// An ISO 8601 date-time with a timezone, such as 2026-01-02T03:04:05Z or 2026-01-02T03:04:05.123+01:00
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Accepts an ISO 8601 date-time; ignores anything else and clamps future times to now. */
function parseWatchedAt(value: unknown): Date | undefined {
  if (typeof value !== "string" || !ISO_DATE_TIME.test(value)) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const now = new Date();
  return date > now ? now : date;
}

// ─── Title Resolution ───────────────────────────────────────────────

async function resolveEpisode(event: WebhookEvent): Promise<{
  showTmdbId: number;
  seasonNumber: number;
  episodeNumber: number;
} | null> {
  const { seasonNumber, episodeNumber } = event;
  if (seasonNumber == null || episodeNumber == null) return null;

  const showTmdbId = await resolveShowTmdbId({
    tmdbId: event.tmdbId,
    imdbId: event.imdbId,
    tvdbId: event.tvdbId,
    title: event.showTitle,
  });

  if (!showTmdbId) return null;
  return { showTmdbId, seasonNumber, episodeNumber };
}

// ─── Deduplication ──────────────────────────────────────────────────

const DEDUP_WINDOW_MS = 5 * 60 * 1000;

/** A watch already logged within 5 minutes either side of `watchedAt`. */
function isDuplicateMovieWatch(userId: string, titleId: string, watchedAt: Date): boolean {
  const since = new Date(watchedAt.getTime() - DEDUP_WINDOW_MS);
  const until = new Date(watchedAt.getTime() + DEDUP_WINDOW_MS);
  return !!getRecentMovieWatch(userId, titleId, since, until);
}

function isDuplicateEpisodeWatch(userId: string, episodeId: string, watchedAt: Date): boolean {
  const since = new Date(watchedAt.getTime() - DEDUP_WINDOW_MS);
  const until = new Date(watchedAt.getTime() + DEDUP_WINDOW_MS);
  return !!getRecentEpisodeWatch(userId, episodeId, since, until);
}

// ─── Event Logging ──────────────────────────────────────────────────

const EVENT_TYPES: Record<WebhookEvent["provider"], string> = {
  plex: "media.scrobble",
  jellyfin: "PlaybackStop",
  emby: "playback.stop",
  kodi: "scrobble",
};

function logEvent(
  connectionId: string,
  event: WebhookEvent | null,
  status: "success" | "ignored" | "error",
  errorMessage?: string,
) {
  insertIntegrationEventTransaction(
    {
      integrationId: connectionId,
      eventType: EVENT_TYPES[event?.provider ?? "jellyfin"],
      mediaType: event?.mediaType ?? null,
      mediaTitle: event?.title ?? null,
      status,
      errorMessage: errorMessage ?? null,
      receivedAt: new Date(),
    },
    connectionId,
  );
}

// ─── Main Processing ────────────────────────────────────────────────

export async function processWebhook(
  connectionId: string,
  userId: string,
  provider: "plex" | "jellyfin" | "emby" | "kodi",
  event: WebhookEvent,
): Promise<{ status: "success" | "ignored" | "error"; message: string }> {
  log.info(`Received ${provider} webhook: ${event.mediaType} "${event.title}"`);
  const watchedAt = event.watchedAt ?? new Date();
  try {
    if (event.mediaType === "movie") {
      const hasExternalId = event.tmdbId || event.imdbId || event.tvdbId;
      const tmdbId = await resolveMovieTmdbId({
        tmdbId: event.tmdbId,
        imdbId: event.imdbId,
        tvdbId: event.tvdbId,
        // Only use title fallback when at least one external ID is present;
        // title-only resolution without year is too unreliable for webhooks
        title: hasExternalId ? event.title : undefined,
      });
      if (!tmdbId) {
        log.warn(`Could not resolve TMDB ID for movie "${event.title}" from ${provider}`);
        logEvent(connectionId, event, "error", "Could not resolve TMDB ID for movie");
        return { status: "error", message: "Could not resolve TMDB ID" };
      }

      const title = await getOrFetchTitleByTmdbId(tmdbId, "movie");
      if (!title) {
        logEvent(connectionId, event, "error", "Failed to import movie");
        return { status: "error", message: "Failed to import movie" };
      }

      if (isDuplicateMovieWatch(userId, title.id, watchedAt)) {
        log.debug(`Duplicate movie watch ignored: "${event.title}"`);
        logEvent(connectionId, event, "ignored", "Duplicate watch within 5 minutes");
        return { status: "ignored", message: "Duplicate watch" };
      }

      logMovieWatch(userId, title.id, provider, watchedAt);
      log.info(`Logged movie watch: "${event.title}" (TMDB ${tmdbId})`);
      logEvent(connectionId, event, "success");
      return { status: "success", message: `Logged watch for ${event.title}` };
    }

    if (event.mediaType === "episode") {
      const resolved = await resolveEpisode(event);
      if (!resolved) {
        log.warn(`Could not resolve episode "${event.title}" from ${provider}`);
        logEvent(connectionId, event, "error", "Could not resolve episode");
        return { status: "error", message: "Could not resolve episode" };
      }

      const title = await getOrFetchTitleByTmdbId(resolved.showTmdbId, "tv");
      if (!title) {
        logEvent(connectionId, event, "error", "Failed to import TV show");
        return { status: "error", message: "Failed to import TV show" };
      }

      // Find the episode in our DB
      let season = findSeasonByTitleAndNumber(title.id, resolved.seasonNumber);

      // Sofa doesn't store specials (season 0). Don't refetch the whole show for them.
      if (!season && resolved.seasonNumber === 0) {
        logEvent(connectionId, event, "ignored", "Specials (season 0) are not tracked");
        return { status: "ignored", message: "Specials are not tracked" };
      }

      let episode = season
        ? findEpisodeBySeasonAndNumber(season.id, resolved.episodeNumber)
        : undefined;

      if (!episode) {
        // Season or episode may be newer than our last TMDB fetch — refresh once.
        try {
          const show = await getTvDetails(resolved.showTmdbId);
          await refreshTvChildren(title.id, resolved.showTmdbId, show.number_of_seasons);
          season = findSeasonByTitleAndNumber(title.id, resolved.seasonNumber);
          episode = season
            ? findEpisodeBySeasonAndNumber(season.id, resolved.episodeNumber)
            : undefined;
        } catch (err) {
          log.warn(`Failed to refresh seasons for TMDB ${resolved.showTmdbId}:`, err);
        }
      }

      if (!season) {
        logEvent(connectionId, event, "error", `Season ${resolved.seasonNumber} not found`);
        return {
          status: "error",
          message: `Season ${resolved.seasonNumber} not found`,
        };
      }

      if (!episode) {
        logEvent(
          connectionId,
          event,
          "error",
          `S${resolved.seasonNumber}E${resolved.episodeNumber} not found`,
        );
        return {
          status: "error",
          message: `S${resolved.seasonNumber}E${resolved.episodeNumber} not found`,
        };
      }

      if (isDuplicateEpisodeWatch(userId, episode.id, watchedAt)) {
        log.debug(`Duplicate episode watch ignored: "${event.title}"`);
        logEvent(connectionId, event, "ignored", "Duplicate watch within 5 minutes");
        return { status: "ignored", message: "Duplicate watch" };
      }

      logEpisodeWatch(userId, episode.id, provider, watchedAt);
      log.info(
        `Logged episode watch: "${event.title}" S${resolved.seasonNumber}E${resolved.episodeNumber}`,
      );
      logEvent(connectionId, event, "success");
      return { status: "success", message: `Logged watch for ${event.title}` };
    }

    logEvent(connectionId, event, "ignored", `Unsupported media type: ${event.mediaType}`);
    return { status: "ignored", message: "Unsupported media type" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    try {
      logEvent(connectionId, event, "error", message);
    } catch {
      // best-effort
    }
    return { status: "error", message };
  }
}
