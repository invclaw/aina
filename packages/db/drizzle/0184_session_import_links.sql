CREATE TABLE IF NOT EXISTS `session_import_threads` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`host_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`provider_thread_id` text NOT NULL,
	`imported_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `session_import_turn_links` (
	`thread_id` text NOT NULL,
	`native_turn_id` text NOT NULL,
	`turn_id` text NOT NULL,
	PRIMARY KEY(`thread_id`, `native_turn_id`),
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
