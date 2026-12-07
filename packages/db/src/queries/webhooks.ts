import { and, eq, gte, lt, lte } from "drizzle-orm";

import { db } from "../client";
import { integrationEvents, integrations, userEpisodeWatches, userMovieWatches } from "../schema";

/** A watch logged within [since, until], if any. */
export function getRecentMovieWatch(userId: string, titleId: string, since: Date, until: Date) {
  return db
    .select()
    .from(userMovieWatches)
    .where(
      and(
        eq(userMovieWatches.userId, userId),
        eq(userMovieWatches.titleId, titleId),
        gte(userMovieWatches.watchedAt, since),
        lte(userMovieWatches.watchedAt, until),
      ),
    )
    .get();
}

/** A watch logged within [since, until], if any. */
export function getRecentEpisodeWatch(userId: string, episodeId: string, since: Date, until: Date) {
  return db
    .select()
    .from(userEpisodeWatches)
    .where(
      and(
        eq(userEpisodeWatches.userId, userId),
        eq(userEpisodeWatches.episodeId, episodeId),
        gte(userEpisodeWatches.watchedAt, since),
        lte(userEpisodeWatches.watchedAt, until),
      ),
    )
    .get();
}

export function insertIntegrationEventTransaction(
  values: typeof integrationEvents.$inferInsert,
  connectionId: string,
): void {
  db.transaction((tx) => {
    tx.insert(integrationEvents).values(values).run();
    tx.update(integrations)
      .set({ lastEventAt: new Date() })
      .where(eq(integrations.id, connectionId))
      .run();
  });
}

export function deleteOldIntegrationEvents(beforeDate: Date): number {
  return db
    .delete(integrationEvents)
    .where(lt(integrationEvents.receivedAt, beforeDate))
    .returning({ id: integrationEvents.id })
    .all().length;
}
