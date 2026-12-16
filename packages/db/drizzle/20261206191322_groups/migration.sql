CREATE TABLE `groupInvites` (
	`id` text PRIMARY KEY,
	`groupId` text NOT NULL,
	`tokenHash` text NOT NULL,
	`createdBy` text,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`usedAt` integer,
	`usedBy` text,
	`revokedAt` integer,
	CONSTRAINT `fk_groupInvites_groupId_groups_id_fk` FOREIGN KEY (`groupId`) REFERENCES `groups`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_groupInvites_createdBy_user_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `user`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_groupInvites_usedBy_user_id_fk` FOREIGN KEY (`usedBy`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `groupMembers` (
	`groupId` text NOT NULL,
	`userId` text NOT NULL,
	`joinedAt` integer NOT NULL,
	CONSTRAINT `fk_groupMembers_groupId_groups_id_fk` FOREIGN KEY (`groupId`) REFERENCES `groups`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_groupMembers_userId_user_id_fk` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `groupSharedTitles` (
	`groupId` text NOT NULL,
	`titleId` text NOT NULL,
	`sharedBy` text,
	`sharedAt` integer NOT NULL,
	CONSTRAINT `fk_groupSharedTitles_groupId_groups_id_fk` FOREIGN KEY (`groupId`) REFERENCES `groups`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_groupSharedTitles_titleId_titles_id_fk` FOREIGN KEY (`titleId`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_groupSharedTitles_sharedBy_user_id_fk` FOREIGN KEY (`sharedBy`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `groupTitleFollowers` (
	`groupId` text NOT NULL,
	`titleId` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `fk_groupTitleFollowers_groupId_groups_id_fk` FOREIGN KEY (`groupId`) REFERENCES `groups`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_groupTitleFollowers_titleId_titles_id_fk` FOREIGN KEY (`titleId`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_groupTitleFollowers_userId_user_id_fk` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `groups` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`createdBy` text,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_groups_createdBy_user_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `userTitleStatus` ADD `addedByUserId` text REFERENCES user(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `userTitleStatus` ADD `updatedByUserId` text REFERENCES user(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `groupInvites_tokenHash` ON `groupInvites` (`tokenHash`);--> statement-breakpoint
CREATE INDEX `groupInvites_groupId` ON `groupInvites` (`groupId`);--> statement-breakpoint
CREATE UNIQUE INDEX `groupMembers_groupId_userId` ON `groupMembers` (`groupId`,`userId`);--> statement-breakpoint
CREATE INDEX `groupMembers_userId` ON `groupMembers` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `groupSharedTitles_groupId_titleId` ON `groupSharedTitles` (`groupId`,`titleId`);--> statement-breakpoint
CREATE INDEX `groupSharedTitles_titleId` ON `groupSharedTitles` (`titleId`);--> statement-breakpoint
CREATE UNIQUE INDEX `groupTitleFollowers_groupId_titleId_userId` ON `groupTitleFollowers` (`groupId`,`titleId`,`userId`);--> statement-breakpoint
CREATE INDEX `groupTitleFollowers_userId` ON `groupTitleFollowers` (`userId`);--> statement-breakpoint
-- Leaving a group (or account deletion) also ends following its titles, and
-- a group without members is deleted.
CREATE TRIGGER `groupMembers_cleanup`
AFTER DELETE ON `groupMembers`
BEGIN
	DELETE FROM `groupTitleFollowers` WHERE `groupId` = OLD.`groupId` AND `userId` = OLD.`userId`;
	DELETE FROM `groups` WHERE `id` = OLD.`groupId`
		AND NOT EXISTS (SELECT 1 FROM `groupMembers` WHERE `groupId` = OLD.`groupId`);
END;--> statement-breakpoint
-- Unsharing a title drops its followers.
CREATE TRIGGER `groupSharedTitles_cleanup`
AFTER DELETE ON `groupSharedTitles`
BEGIN
	DELETE FROM `groupTitleFollowers` WHERE `groupId` = OLD.`groupId` AND `titleId` = OLD.`titleId`;
END;
