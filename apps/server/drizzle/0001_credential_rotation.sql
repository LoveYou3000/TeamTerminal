CREATE TABLE `terminal_credential_rotations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`team_id` text NOT NULL,
	`team_name` text NOT NULL,
	`terminal_id` text,
	`terminal_name` text NOT NULL,
	`auth_kind` text NOT NULL,
	`kind` text NOT NULL,
	`rotated_at` text NOT NULL,
	`period_days` integer,
	`expires_at` text
);
--> statement-breakpoint
CREATE INDEX `terminal_credential_rotations_terminal_idx` ON `terminal_credential_rotations` (`terminal_id`);--> statement-breakpoint
CREATE INDEX `terminal_credential_rotations_rotated_at_idx` ON `terminal_credential_rotations` (`rotated_at`);--> statement-breakpoint
ALTER TABLE `terminals` ADD `rotation_period_days` integer;--> statement-breakpoint
ALTER TABLE `terminals` ADD `credential_rotated_at` text;--> statement-breakpoint
ALTER TABLE `terminals` ADD `credential_expires_at` text;--> statement-breakpoint
CREATE INDEX `terminals_credential_expires_idx` ON `terminals` (`credential_expires_at`);