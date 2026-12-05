CREATE TABLE IF NOT EXISTS `adviser_failures` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `adviser_leases` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ai_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`month` text NOT NULL,
	`cents` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_month_idx` ON `ai_reservations` (`month`);--> statement-breakpoint
CREATE INDEX `ai_owner_idx` ON `ai_reservations` (`owner`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `research_evidence_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `test_reset_archives` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`archive_user` text NOT NULL,
	`archive_owner` text NOT NULL,
	`active_workspace` text,
	`entitlement` text NOT NULL,
	`fresh_workspace` text NOT NULL,
	`actor` text NOT NULL,
	`created_at` integer NOT NULL,
	`restored_at` integer,
	`restore_token` text
);
