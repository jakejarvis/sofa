import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { closeSync, openSync, readSync } from "node:fs";
import path from "node:path";

import type { Logger } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";

import { DATABASE_URL } from "@sofa/config";
import { createLogger } from "@sofa/logger";

import { findMissingBackupTables, isFromNewerVersion } from "./backup-tables";

const log = createLogger("drizzle");

const drizzleLogger: Logger = {
  logQuery(query: string, params: unknown[]) {
    log.debug(query, params.length ? params : "");
  },
};

export class DatabaseRestoreInProgressError extends Error {
  constructor(message = "Database is temporarily unavailable during restore") {
    super(message);
    this.name = "DatabaseRestoreInProgressError";
  }
}

// Lazy-init singleton via globalThis. Next.js evaluates module-level code at
// build time (when no database exists) and re-imports modules on HMR in dev
// (which would create duplicate connections). Stashing the instances on
// globalThis and wrapping `db` in a Proxy defers all real work to the first
// property access at runtime, sidestepping both problems.
//
// Only the Drizzle instance (`db`) is exported as a Proxy — the raw bun:sqlite
// Database is kept internal because its native C++ methods lose their `this`
// binding when accessed through Reflect.get, so a Proxy around it would break.
// Use `closeDatabase()` for graceful shutdown instead.

const globalForDb = globalThis as unknown as {
  db: ReturnType<typeof drizzle> | undefined;
  client: Database | undefined;
  accessBlocked: boolean | undefined;
};

const dbAccessBypass = new AsyncLocalStorage<boolean>();

function assertDatabaseAccessible() {
  if (globalForDb.accessBlocked && !dbAccessBypass.getStore()) {
    throw new DatabaseRestoreInProgressError();
  }
}

function getClient() {
  assertDatabaseAccessible();
  if (!globalForDb.client) {
    globalForDb.client = new Database(DATABASE_URL);
    globalForDb.client.run("PRAGMA journal_mode = WAL");
    globalForDb.client.run("PRAGMA foreign_keys = ON");
    globalForDb.client.run("PRAGMA busy_timeout = 5000");
    globalForDb.client.run("PRAGMA synchronous = NORMAL");
    globalForDb.client.run("PRAGMA cache_size = -64000");
    globalForDb.client.run("PRAGMA temp_store = MEMORY");
    globalForDb.client.run("PRAGMA mmap_size = 268435456");
    // Gather planner statistics now instead of waiting for the weekly optimize job
    // (SQLite's recommendation for long-lived connections).
    globalForDb.client.run("PRAGMA optimize=0x10002");
  }
  return globalForDb.client;
}

function getDb() {
  assertDatabaseAccessible();
  if (!globalForDb.db) {
    globalForDb.db = drizzle({
      client: getClient(),
      logger: drizzleLogger,
    });
  }
  return globalForDb.db;
}

export const db = new Proxy({} as ReturnType<typeof drizzle>, {
  get(_, prop) {
    assertDatabaseAccessible();
    return Reflect.get(getDb(), prop);
  },
});

/** Checkpoint the WAL and refresh query planner statistics. */
export function optimizeDatabase() {
  getClient().run("PRAGMA wal_checkpoint(TRUNCATE)");
  getClient().run("PRAGMA optimize");
}

export function vacuumDatabase(into: string): void {
  getClient().run("VACUUM INTO ?", [into]);
}

export function isDatabaseAccessBlocked(): boolean {
  return globalForDb.accessBlocked === true;
}

export async function withDatabaseAccessBlocked<T>(fn: () => Promise<T> | T): Promise<T> {
  globalForDb.accessBlocked = true;
  try {
    return await dbAccessBypass.run(true, fn);
  } finally {
    globalForDb.accessBlocked = false;
  }
}

/** Close the current connection, and clear singletons so the Proxy re-initializes on next access. */
export function closeDatabase() {
  globalForDb.client?.close();
  globalForDb.client = undefined;
  globalForDb.db = undefined;
}

// ─── Backup validation ──────────────────────────────────────────────

const SQLITE_MAGIC = "SQLite format 3\0";

export function validateBackupDatabase(filePath: string): void {
  // Check SQLite magic bytes before opening with Database() to avoid
  // passing arbitrary files to the SQLite parser.
  const header = Buffer.alloc(16);
  const fd = openSync(filePath, "r");
  try {
    readSync(fd, header, 0, 16, 0);
  } finally {
    closeSync(fd);
  }
  if (header.toString("ascii", 0, 16) !== SQLITE_MAGIC) {
    throw new Error("Not a valid SQLite database file");
  }

  const validationDb = new Database(filePath, { readonly: true });
  try {
    const integrityRows = validationDb.query("PRAGMA integrity_check").all() as {
      integrity_check: string;
    }[];
    if (integrityRows.length === 0 || integrityRows.some((row) => row.integrity_check !== "ok")) {
      throw new Error("Database integrity check failed");
    }

    const foreignKeyErrors = validationDb.query("PRAGMA foreign_key_check").all();
    if (foreignKeyErrors.length > 0) {
      throw new Error("Database foreign key check failed");
    }

    // Views count too: `userEpisodeWatches` became a view when watches were
    // split into events and participants.
    const tableRows = validationDb
      .query("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")
      .all() as { name: string }[];
    const missing = findMissingBackupTables(tableRows.map((row) => row.name));
    if (missing.length > 0) {
      throw new Error(`Invalid backup: missing required tables (${missing.join(", ")})`);
    }

    const applied = (
      validationDb.query("SELECT created_at FROM __drizzle_migrations").all() as {
        created_at: number | string;
      }[]
    ).map((row) => Number(row.created_at));
    // Same folder as getMigrationsFolder() in migrate.ts (not importable here: circular).
    const local = readMigrationFiles({
      migrationsFolder: path.join(import.meta.dir, "../drizzle"),
    }).map((m) => m.folderMillis);
    if (isFromNewerVersion(applied, local)) {
      throw new Error("Backup is from a newer version of Sofa");
    }
  } finally {
    validationDb.close();
  }
}
