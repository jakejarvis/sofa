/**
 * Tables a file must contain to be accepted as a Sofa backup.
 *
 * Only tables that have existed in every release since v0.1.0 belong here.
 * Restore runs migrations after swapping the file in, which creates any newer
 * tables — so requiring the *current* schema would reject every backup taken
 * before the most recent table was added. `__drizzle_migrations` proves the file
 * is a migrated Sofa database and is what lets those migrations run.
 *
 * Never add a newly created table to this list.
 *
 * `userEpisodeWatches` and `userMovieWatches` are tables in older backups and
 * views (over the watch event and participant tables) in newer ones, so either
 * is accepted for them. Every other name must be a table.
 */
export const REQUIRED_BACKUP_TABLES: readonly string[] = [
  "__drizzle_migrations",
  "account",
  "appSettings",
  "cronRuns",
  "episodes",
  "genres",
  "importJobs",
  "integrationEvents",
  "integrations",
  "personFilmography",
  "persons",
  "seasons",
  "session",
  "titleCast",
  "titleGenres",
  "titleRecommendations",
  "titles",
  "user",
  "userEpisodeWatches",
  "userMovieWatches",
  "userRatings",
  "userTitleStatus",
  "verification",
];

/** Required tables that may also be views (see {@link REQUIRED_BACKUP_TABLES}). */
const VIEW_BACKUP_TABLES: ReadonlySet<string> = new Set(["userEpisodeWatches", "userMovieWatches"]);

export interface SchemaObject {
  name: string;
  /** `type` from `sqlite_master`: "table", "view", "index" or "trigger". */
  type: string;
}

/** Return the required backup tables that are absent from `objects`. */
export function findMissingBackupTables(objects: Iterable<SchemaObject>): string[] {
  const present = new Set<string>();
  for (const { name, type } of objects) {
    if (type === "table" || (type === "view" && VIEW_BACKUP_TABLES.has(name))) {
      present.add(name);
    }
  }
  return REQUIRED_BACKUP_TABLES.filter((table) => !present.has(table));
}

/**
 * True when the backup has applied a migration newer than any this build ships —
 * i.e. it was taken on a newer Sofa version and would run under code that doesn't know its schema.
 */
export function isFromNewerVersion(
  appliedCreatedAt: Iterable<number | string>,
  localFolderMillis: Iterable<number>,
): boolean {
  const newestLocal = Math.max(0, ...localFolderMillis);
  for (const createdAt of appliedCreatedAt) {
    if (Number(createdAt) > newestLocal) return true;
  }
  return false;
}
