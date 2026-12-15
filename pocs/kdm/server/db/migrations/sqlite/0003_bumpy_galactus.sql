CREATE TABLE `pages_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`pageId` text NOT NULL,
	`locale` text NOT NULL,
	`content` text NOT NULL,
	`createdAt` integer NOT NULL,
	`createdBy` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pages_versions_team_page_locale_created_idx` ON `pages_versions` (`teamId`,`pageId`,`locale`,`createdAt`);