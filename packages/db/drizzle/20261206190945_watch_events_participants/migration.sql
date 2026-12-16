CREATE TABLE `episodeWatchEvents` (
	`id` text PRIMARY KEY,
	`episodeId` text NOT NULL,
	`watchedAt` integer NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`actorUserId` text,
	CONSTRAINT `fk_episodeWatchEvents_episodeId_episodes_id_fk` FOREIGN KEY (`episodeId`) REFERENCES `episodes`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_episodeWatchEvents_actorUserId_user_id_fk` FOREIGN KEY (`actorUserId`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `episodeWatchParticipants` (
	`id` text PRIMARY KEY,
	`eventId` text NOT NULL,
	`userId` text NOT NULL,
	`episodeId` text NOT NULL,
	`watchedAt` integer NOT NULL,
	CONSTRAINT `fk_episodeWatchParticipants_eventId_episodeWatchEvents_id_fk` FOREIGN KEY (`eventId`) REFERENCES `episodeWatchEvents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_episodeWatchParticipants_userId_user_id_fk` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_episodeWatchParticipants_episodeId_episodes_id_fk` FOREIGN KEY (`episodeId`) REFERENCES `episodes`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `movieWatchEvents` (
	`id` text PRIMARY KEY,
	`titleId` text NOT NULL,
	`watchedAt` integer NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`actorUserId` text,
	CONSTRAINT `fk_movieWatchEvents_titleId_titles_id_fk` FOREIGN KEY (`titleId`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_movieWatchEvents_actorUserId_user_id_fk` FOREIGN KEY (`actorUserId`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `movieWatchParticipants` (
	`id` text PRIMARY KEY,
	`eventId` text NOT NULL,
	`userId` text NOT NULL,
	`titleId` text NOT NULL,
	`watchedAt` integer NOT NULL,
	CONSTRAINT `fk_movieWatchParticipants_eventId_movieWatchEvents_id_fk` FOREIGN KEY (`eventId`) REFERENCES `movieWatchEvents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_movieWatchParticipants_userId_user_id_fk` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_movieWatchParticipants_titleId_titles_id_fk` FOREIGN KEY (`titleId`) REFERENCES `titles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
DROP INDEX IF EXISTS `userEpisodeWatches_userId_watchedAt`;--> statement-breakpoint
DROP INDEX IF EXISTS `userEpisodeWatches_episodeId`;--> statement-breakpoint
DROP INDEX IF EXISTS `userEpisodeWatches_userId_episodeId`;--> statement-breakpoint
DROP INDEX IF EXISTS `userMovieWatches_userId_watchedAt`;--> statement-breakpoint
DROP INDEX IF EXISTS `userMovieWatches_titleId`;--> statement-breakpoint
DROP INDEX IF EXISTS `userMovieWatches_userId_titleId`;--> statement-breakpoint
CREATE INDEX `episodeWatchEvents_episodeId` ON `episodeWatchEvents` (`episodeId`);--> statement-breakpoint
CREATE INDEX `episodeWatchEvents_watchedAt` ON `episodeWatchEvents` (`watchedAt`);--> statement-breakpoint
CREATE UNIQUE INDEX `episodeWatchParticipants_eventId_userId` ON `episodeWatchParticipants` (`eventId`,`userId`);--> statement-breakpoint
CREATE INDEX `episodeWatchParticipants_userId_watchedAt` ON `episodeWatchParticipants` (`userId`,`watchedAt`);--> statement-breakpoint
CREATE INDEX `episodeWatchParticipants_userId_episodeId` ON `episodeWatchParticipants` (`userId`,`episodeId`);--> statement-breakpoint
CREATE INDEX `episodeWatchParticipants_episodeId` ON `episodeWatchParticipants` (`episodeId`);--> statement-breakpoint
CREATE INDEX `movieWatchEvents_titleId` ON `movieWatchEvents` (`titleId`);--> statement-breakpoint
CREATE INDEX `movieWatchEvents_watchedAt` ON `movieWatchEvents` (`watchedAt`);--> statement-breakpoint
CREATE UNIQUE INDEX `movieWatchParticipants_eventId_userId` ON `movieWatchParticipants` (`eventId`,`userId`);--> statement-breakpoint
CREATE INDEX `movieWatchParticipants_userId_watchedAt` ON `movieWatchParticipants` (`userId`,`watchedAt`);--> statement-breakpoint
CREATE INDEX `movieWatchParticipants_userId_titleId` ON `movieWatchParticipants` (`userId`,`titleId`);--> statement-breakpoint
CREATE INDEX `movieWatchParticipants_titleId` ON `movieWatchParticipants` (`titleId`);--> statement-breakpoint
-- Move every existing episode watch into an event with a single participant.
-- Both keep the old row id, so watch ids seen by clients stay valid.
INSERT INTO `episodeWatchEvents` (`id`, `episodeId`, `watchedAt`, `source`, `actorUserId`)
	SELECT `id`, `episodeId`, `watchedAt`, `source`, `userId` FROM `userEpisodeWatches`;--> statement-breakpoint
INSERT INTO `episodeWatchParticipants` (`id`, `eventId`, `userId`, `episodeId`, `watchedAt`)
	SELECT `id`, `id`, `userId`, `episodeId`, `watchedAt` FROM `userEpisodeWatches`;--> statement-breakpoint
DROP TABLE `userEpisodeWatches`;--> statement-breakpoint
-- Same for movie watches.
INSERT INTO `movieWatchEvents` (`id`, `titleId`, `watchedAt`, `source`, `actorUserId`)
	SELECT `id`, `titleId`, `watchedAt`, `source`, `userId` FROM `userMovieWatches`;--> statement-breakpoint
INSERT INTO `movieWatchParticipants` (`id`, `eventId`, `userId`, `titleId`, `watchedAt`)
	SELECT `id`, `id`, `userId`, `titleId`, `watchedAt` FROM `userMovieWatches`;--> statement-breakpoint
DROP TABLE `userMovieWatches`;--> statement-breakpoint
CREATE VIEW `userEpisodeWatches` AS SELECT p."id" AS "id", p."userId" AS "userId", p."episodeId" AS "episodeId", p."watchedAt" AS "watchedAt", e."source" AS "source", e."id" AS "eventId", e."actorUserId" AS "actorUserId" FROM "episodeWatchParticipants" p JOIN "episodeWatchEvents" e ON e."id" = p."eventId";--> statement-breakpoint
CREATE VIEW `userMovieWatches` AS SELECT p."id" AS "id", p."userId" AS "userId", p."titleId" AS "titleId", p."watchedAt" AS "watchedAt", e."source" AS "source", e."id" AS "eventId", e."actorUserId" AS "actorUserId" FROM "movieWatchParticipants" p JOIN "movieWatchEvents" e ON e."id" = p."eventId";--> statement-breakpoint
-- An event without participants is meaningless: delete it when its last
-- participant goes, whether removed directly or via a user cascade.
CREATE TRIGGER `episodeWatchParticipants_cleanup`
AFTER DELETE ON `episodeWatchParticipants`
WHEN NOT EXISTS (SELECT 1 FROM `episodeWatchParticipants` WHERE `eventId` = OLD.`eventId`)
BEGIN
	DELETE FROM `episodeWatchEvents` WHERE `id` = OLD.`eventId`;
END;--> statement-breakpoint
-- Participants carry copies of episodeId/watchedAt for indexed per-user reads.
CREATE TRIGGER `episodeWatchEvents_sync`
AFTER UPDATE OF `episodeId`, `watchedAt` ON `episodeWatchEvents`
BEGIN
	UPDATE `episodeWatchParticipants`
	SET `episodeId` = NEW.`episodeId`, `watchedAt` = NEW.`watchedAt`
	WHERE `eventId` = NEW.`id`;
END;--> statement-breakpoint
-- An event without participants is meaningless: delete it when its last
-- participant goes, whether removed directly or via a user cascade.
CREATE TRIGGER `movieWatchParticipants_cleanup`
AFTER DELETE ON `movieWatchParticipants`
WHEN NOT EXISTS (SELECT 1 FROM `movieWatchParticipants` WHERE `eventId` = OLD.`eventId`)
BEGIN
	DELETE FROM `movieWatchEvents` WHERE `id` = OLD.`eventId`;
END;--> statement-breakpoint
-- Participants carry copies of titleId/watchedAt for indexed per-user reads.
CREATE TRIGGER `movieWatchEvents_sync`
AFTER UPDATE OF `titleId`, `watchedAt` ON `movieWatchEvents`
BEGIN
	UPDATE `movieWatchParticipants`
	SET `titleId` = NEW.`titleId`, `watchedAt` = NEW.`watchedAt`
	WHERE `eventId` = NEW.`id`;
END;
