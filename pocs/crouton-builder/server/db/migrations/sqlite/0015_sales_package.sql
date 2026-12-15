CREATE TABLE `sales_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`title` text NOT NULL,
	`displayOrder` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`isReusable` integer,
	`isActive` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_events` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`eventType` text,
	`startDate` integer,
	`endDate` integer,
	`status` text NOT NULL,
	`isCurrent` integer,
	`requiresClient` integer,
	`helperPin` text,
	`currency` text,
	`metadata` text,
	`archivedAt` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_events_team_slug_idx` ON `sales_events` (`teamId`,`slug`);--> statement-breakpoint
CREATE TABLE `sales_eventsettings` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`settingKey` text NOT NULL,
	`settingValue` text,
	`description` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_kdsbumps` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`orderId` text NOT NULL,
	`locationId` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_locations` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`title` text NOT NULL,
	`requiresHandover` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_orderitems` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`orderId` text NOT NULL,
	`productId` text NOT NULL,
	`quantity` integer NOT NULL,
	`unitPrice` real NOT NULL,
	`totalPrice` real NOT NULL,
	`remarks` text,
	`selectedOptions` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`clientId` text,
	`clientName` text,
	`eventOrderNumber` integer,
	`overallRemarks` text,
	`locationRemarks` text,
	`isPersonnel` integer,
	`status` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_printers` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`locationId` text,
	`title` text NOT NULL,
	`ipAddress` text NOT NULL,
	`port` text,
	`status` text,
	`type` text,
	`driver` text,
	`config` text,
	`showPrices` integer,
	`isActive` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_printqueues` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`eventId` text NOT NULL,
	`orderId` text NOT NULL,
	`printerId` text NOT NULL,
	`locationId` text,
	`status` text NOT NULL,
	`printData` text NOT NULL,
	`printMode` text,
	`errorMessage` text,
	`retryCount` text,
	`completedAt` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_products` (
	`id` text PRIMARY KEY NOT NULL,
	`teamId` text NOT NULL,
	`owner` text NOT NULL,
	`order` integer NOT NULL,
	`eventId` text NOT NULL,
	`categoryId` text NOT NULL,
	`locationId` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`price` real NOT NULL,
	`isActive` integer,
	`requiresRemark` integer,
	`remarkPrompt` text,
	`hasOptions` integer,
	`multipleOptionsAllowed` integer,
	`options` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`updatedBy` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_sync_conflicts` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`device_id` text,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`reason` text NOT NULL,
	`lost_json` text NOT NULL,
	`kept_json` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_sales_sync_conflicts_team` ON `sales_sync_conflicts` (`team_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sales_sync_outbox` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`operation` text NOT NULL,
	`order_id` text,
	`team_id` text,
	`event_id` text,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL,
	`synced_at` integer
);
--> statement-breakpoint
CREATE INDEX `idx_sales_sync_outbox_pending` ON `sales_sync_outbox` (`synced_at`,`seq`);--> statement-breakpoint
CREATE INDEX `idx_sales_sync_outbox_entity` ON `sales_sync_outbox` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `sales_sync_pull_state` (
	`id` text PRIMARY KEY NOT NULL,
	`cursor` integer NOT NULL,
	`skip` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_sync_status` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text,
	`last_contact_at` integer,
	`last_event_at` integer,
	`last_batch_applied` integer NOT NULL,
	`last_pull_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales_sync_tombstones` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`team_id` text NOT NULL,
	`deleted_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_sales_sync_tombstones_entity` ON `sales_sync_tombstones` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `print_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`printer_id` text NOT NULL,
	`printer_ip` text,
	`printer_port` integer NOT NULL,
	`printer_title` text,
	`location_id` text,
	`team_id` text,
	`event_id` text,
	`ref_type` text,
	`ref_id` text,
	`driver` text NOT NULL,
	`status` text NOT NULL,
	`payload` text NOT NULL,
	`print_mode` text NOT NULL,
	`error_message` text,
	`retry_count` text NOT NULL,
	`completed_at` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_print_jobs_drain` ON `print_jobs` (`status`,`driver`,`event_id`);--> statement-breakpoint
CREATE INDEX `idx_print_jobs_printer` ON `print_jobs` (`printer_id`);--> statement-breakpoint
CREATE INDEX `idx_print_jobs_ref` ON `print_jobs` (`ref_type`,`ref_id`);--> statement-breakpoint
CREATE INDEX `idx_print_jobs_source` ON `print_jobs` (`source`);--> statement-breakpoint
CREATE TABLE `print_transports` (
	`event_id` text PRIMARY KEY NOT NULL,
	`team_id` text,
	`transport` text NOT NULL,
	`last_spooler_poll_at` text,
	`last_drainer_tick_at` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `printers` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`team_id` text,
	`event_id` text,
	`location_id` text,
	`title` text NOT NULL,
	`driver` text NOT NULL,
	`ip_address` text,
	`port` integer NOT NULL,
	`type` text,
	`status` integer NOT NULL,
	`show_prices` integer NOT NULL,
	`is_active` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_printers_source` ON `printers` (`source`);--> statement-breakpoint
CREATE INDEX `idx_printers_event` ON `printers` (`event_id`);--> statement-breakpoint
CREATE INDEX `idx_printers_location` ON `printers` (`location_id`);