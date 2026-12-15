import { serveStatic } from "@hono/bun";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";

import { CACHE_DIR } from "@sofa/config";
import { createBackup, ensureBackupDir } from "@sofa/core/backup";
import { recoverInterruptedCronRuns } from "@sofa/core/cron";
import { ensureImageDirs, imageCacheEnabled } from "@sofa/core/image-cache";
import { registerJobScheduleProvider } from "@sofa/core/system-health";
import { closeDatabase, isDatabaseAccessBlocked } from "@sofa/db/client";
import { hasPendingMigrations, runMigrations } from "@sofa/db/migrate";
import { clearFinishedImportPayloads, recoverStaleImportJobs } from "@sofa/db/queries/imports";
import { seedPlatforms } from "@sofa/db/seed-platforms";
import { createLogger } from "@sofa/logger";

import { apiBodyLimit, UPLOAD_BODY_LIMIT } from "./body-limits";
import { getJobSchedules, startJobs, stopJobs } from "./cron";
import { imageSecurityHeaders } from "./image-headers";
import { handler as rpcHandler } from "./orpc/handler";
import { openApiHandler } from "./orpc/openapi-handler";
import { rejectCrossSiteRequests, SECURITY_HEADERS_OPTIONS } from "./request-guards";
import authRoutes from "./routes/auth";
import avatarsRoutes from "./routes/avatars";
import backupsRoutes from "./routes/backups";
import exportRoutes from "./routes/export";
import healthRoutes from "./routes/health";
import imagesRoutes from "./routes/images";
import listsRoutes from "./routes/lists";
import webhooksRoutes from "./routes/webhooks";

const log = createLogger("server");

// ─── Startup ──────────────────────────────────────────────────

// Ensure directories
if (imageCacheEnabled()) {
  await ensureImageDirs();
}
await ensureBackupDir();

// Run database migrations. Migrations can rewrite data; keep a copy of an existing database
// before applying them.
if (hasPendingMigrations()) {
  log.info("Pending database migrations found; creating a pre-upgrade backup...");
  await createBackup("pre-migration");
}
runMigrations();

// Seed streaming platforms (idempotent upsert)
seedPlatforms();

// Recover import jobs left in running/pending state from a previous crash
const recoveredJobs = recoverStaleImportJobs();
if (recoveredJobs > 0) {
  log.warn(`Recovered ${recoveredJobs} stale import job(s) from previous shutdown`);
}

// Background job runs left "running" by a previous crash would otherwise look active forever
const interruptedRuns = recoverInterruptedCronRuns();
if (interruptedRuns > 0) {
  log.warn(`Marked ${interruptedRuns} interrupted background job run(s) as failed`);
}

// Payloads of finished imports are never read again; reclaim the space (and keep backups small).
const clearedPayloads = clearFinishedImportPayloads();
if (clearedPayloads > 0) {
  log.info(`Cleared stored payloads of ${clearedPayloads} finished import job(s)`);
}

// Wire up job schedule provider for system health
registerJobScheduleProvider(getJobSchedules);

// Start background jobs
startJobs();

// ─── App ──────────────────────────────────────────────────────

const app = new Hono();

// CORS — allow the web app's origin
app.use(
  "*",
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
    credentials: true,
    maxAge: 86400,
  }),
);

// Image responses get a sandboxing CSP; registered first so secureHeaders' CSP doesn't replace it.
app.use("/images/*", imageSecurityHeaders);
app.use("/api/avatars/*", imageSecurityHeaders);
app.use("*", secureHeaders(SECURITY_HEADERS_OPTIONS));

app.use("*", async (c, next) => {
  if (isDatabaseAccessBlocked() && c.req.path !== "/api/health") {
    return c.json({ error: "Service unavailable during database restore" }, 503);
  }
  await next();
});

// Browsers may only call the API from Sofa's own origin(s).
app.use("/rpc/*", rejectCrossSiteRequests);
app.use("/api/v1/*", rejectCrossSiteRequests);

// Request body limits (see body-limits.ts); Better Auth and webhook bodies are small.
app.use("/rpc/*", apiBodyLimit);
app.use("/api/v1/*", apiBodyLimit);
app.use("/api/auth/*", bodyLimit({ maxSize: 1024 * 1024 }));
app.use("/api/webhooks/*", bodyLimit({ maxSize: 10 * 1024 * 1024 }));

// Non-RPC routes
app.route("/api/health", healthRoutes);
app.route("/api/auth", authRoutes);
app.route("/api/avatars", avatarsRoutes);
app.route("/api/backup", backupsRoutes);
app.route("/api/export", exportRoutes);
app.route("/api/webhooks", webhooksRoutes);
app.route("/api/lists", listsRoutes);

// Cached images — serve from disk (fast path), fall back to TMDB fetch on miss
if (imageCacheEnabled()) {
  app.use(
    "/images/*",
    serveStatic({
      root: CACHE_DIR,
      rewriteRequestPath: (path) => path.replace("/images", ""),
      onFound: (_path, c) => {
        c.header("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );
}
app.route("/images", imagesRoutes);

// oRPC RPC handler
app.all("/rpc/*", async (c) => {
  const { response } = await rpcHandler.handle(c.req.raw, {
    prefix: "/rpc",
    context: { headers: c.req.raw.headers },
  });
  return response ?? c.text("Not found", 404);
});

// oRPC OpenAPI handler + Scalar docs
const handleOpenApi = async (c: Context) => {
  const { response } = await openApiHandler.handle(c.req.raw, {
    prefix: "/api/v1",
    context: { headers: c.req.raw.headers },
  });
  return response ?? c.text("Not found", 404);
};

app.all("/api/v1", handleOpenApi);
app.all("/api/v1/*", handleOpenApi);

// ─── SPA static serving (production) ─────────────────────────

if (process.env.NODE_ENV === "production") {
  const { resolve } = await import("node:path");
  const spaDir = resolve(import.meta.dir, "../../../apps/web/dist");

  // Hashed assets — immutable cache
  app.use(
    "/assets/*",
    serveStatic({
      root: spaDir,
      onFound: (_path, c) => {
        c.header("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );
  // Return 404 for missing /assets/* (stale chunks after deploy) instead of SPA fallback
  app.all("/assets/*", (c) => c.text("Not found", 404));
  // Other static files (icons, manifest, etc.)
  app.use("*", serveStatic({ root: spaDir }));
  // SPA fallback — serve index.html for all unmatched routes
  app.get("*", serveStatic({ root: spaDir, path: "/index.html" }));
}

// ─── Graceful shutdown ────────────────────────────────────────

const shutdown = () => {
  log.info("Stopping scheduler...");
  stopJobs();
  log.info("Closing database...");
  closeDatabase();
  log.info("Clean shutdown complete");
  process.exit(0);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

const port = Number(process.env.PORT || process.env.API_PORT || 3001);
const server = Bun.serve({
  port,
  fetch: app.fetch,
  maxRequestBodySize: UPLOAD_BODY_LIMIT,
});

log.info(
  `🍿 Sofa${process.env.APP_VERSION ? ` v${process.env.APP_VERSION}` : ""}: Now playing at ${server.url.origin}`,
  {
    address: server.hostname,
    port: server.port,
  },
);

export default server;
