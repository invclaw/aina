CREATE TABLE IF NOT EXISTS `antigravity_upgrades` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`host_id` text,
	`native_id` text,
	`access` text NOT NULL,
	`failure` text,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
