CREATE TABLE "balls" (
	"match_id" text NOT NULL,
	"seq" bigint NOT NULL,
	"game_no" integer NOT NULL,
	"innings" smallint NOT NULL,
	"over" smallint NOT NULL,
	"legal_in_over" smallint NOT NULL,
	"delivery_in_over" smallint NOT NULL,
	"batting_team_id" text NOT NULL,
	"striker_id" text NOT NULL,
	"non_striker_id" text NOT NULL,
	"bowler_id" text NOT NULL,
	"runs_bat" smallint DEFAULT 0 NOT NULL,
	"extra_type" text DEFAULT 'none' NOT NULL,
	"extra_runs" smallint DEFAULT 0 NOT NULL,
	"is_legal" boolean NOT NULL,
	"total_runs" smallint GENERATED ALWAYS AS (runs_bat + extra_runs) STORED,
	"wicket_kind" text,
	"player_out_id" text,
	"fielder_id" text,
	"score" jsonb NOT NULL,
	"commentary" text,
	"commentary_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "balls_pkey" PRIMARY KEY("match_id","seq"),
	CONSTRAINT "balls_seq_check" CHECK ("balls"."seq" > 0),
	CONSTRAINT "balls_innings_check" CHECK ("balls"."innings" IN (1, 2)),
	CONSTRAINT "balls_position_check" CHECK ("balls"."over" >= 0 AND "balls"."legal_in_over" BETWEEN 0 AND 6 AND "balls"."delivery_in_over" >= 1),
	CONSTRAINT "balls_runs_check" CHECK ("balls"."runs_bat" BETWEEN 0 AND 7 AND "balls"."extra_runs" BETWEEN 0 AND 7),
	CONSTRAINT "balls_extra_type_check" CHECK ("balls"."extra_type" IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')),
	CONSTRAINT "balls_legal_check" CHECK ("balls"."is_legal" = ("balls"."extra_type" NOT IN ('wide', 'no_ball'))),
	CONSTRAINT "balls_extra_runs_check" CHECK (("balls"."extra_type" = 'none' AND "balls"."extra_runs" = 0)
        OR ("balls"."extra_type" IN ('wide', 'no_ball') AND "balls"."extra_runs" >= 1)
        OR ("balls"."extra_type" IN ('bye', 'leg_bye') AND "balls"."extra_runs" >= 1 AND "balls"."runs_bat" = 0)),
	CONSTRAINT "balls_wide_bat_check" CHECK ("balls"."extra_type" <> 'wide' OR "balls"."runs_bat" = 0),
	CONSTRAINT "balls_wicket_kind_check" CHECK ("balls"."wicket_kind" IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')),
	CONSTRAINT "balls_wicket_check" CHECK (("balls"."wicket_kind" IS NULL) = ("balls"."player_out_id" IS NULL)),
	CONSTRAINT "balls_wicket_wide_check" CHECK ("balls"."extra_type" <> 'wide' OR "balls"."wicket_kind" IS NULL OR "balls"."wicket_kind" IN ('run_out', 'stumped', 'hit_wicket')),
	CONSTRAINT "balls_score_check" CHECK (jsonb_typeof("balls"."score") = 'object' AND "balls"."score" ?& ARRAY['runs', 'wickets', 'overs', 'runRate']),
	CONSTRAINT "balls_commentary_check" CHECK (("balls"."commentary" IS NULL) = ("balls"."commentary_source" IS NULL)
        AND ("balls"."commentary" IS NULL OR char_length("balls"."commentary") <= 280)
        AND ("balls"."commentary_source" IS NULL OR "balls"."commentary_source" IN ('llm', 'template')))
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"user_id" uuid,
	"author_name" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'visible' NOT NULL,
	"moderation_category" text,
	"moderation_source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_text_check" CHECK (char_length("chat_messages"."text") BETWEEN 1 AND 280),
	CONSTRAINT "chat_messages_status_check" CHECK ("chat_messages"."status" IN ('visible', 'blocked', 'removed')),
	CONSTRAINT "chat_messages_category_check" CHECK ("chat_messages"."moderation_category" IS NULL
        OR "chat_messages"."moderation_category" IN ('ok', 'abuse', 'hate', 'sexual', 'threat', 'spam', 'pii', 'link')),
	CONSTRAINT "chat_messages_source_check" CHECK ("chat_messages"."moderation_source" IN ('local', 'llm', 'llm_async'))
);
--> statement-breakpoint
CREATE TABLE "innings_summaries" (
	"match_id" text NOT NULL,
	"game_no" integer NOT NULL,
	"innings" smallint NOT NULL,
	"summary" text NOT NULL,
	"highlights" jsonb NOT NULL,
	"source" text NOT NULL,
	"as_of_seq" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "innings_summaries_pkey" PRIMARY KEY("match_id","game_no","innings"),
	CONSTRAINT "innings_summaries_innings_check" CHECK ("innings_summaries"."innings" IN (1, 2)),
	CONSTRAINT "innings_summaries_summary_check" CHECK (char_length("innings_summaries"."summary") BETWEEN 1 AND 1200),
	CONSTRAINT "innings_summaries_highlights_check" CHECK (jsonb_typeof("innings_summaries"."highlights") = 'array' AND jsonb_array_length("innings_summaries"."highlights") = 3),
	CONSTRAINT "innings_summaries_source_check" CHECK ("innings_summaries"."source" IN ('llm', 'template'))
);
--> statement-breakpoint
CREATE TABLE "match_state" (
	"match_id" text PRIMARY KEY NOT NULL,
	"game_no" integer NOT NULL,
	"innings" smallint NOT NULL,
	"batting_team_id" text NOT NULL,
	"bowling_team_id" text NOT NULL,
	"runs" integer DEFAULT 0 NOT NULL,
	"wickets" smallint DEFAULT 0 NOT NULL,
	"legal_balls" smallint DEFAULT 0 NOT NULL,
	"last_ball_over" smallint DEFAULT -1 NOT NULL,
	"target" integer,
	"striker_id" text NOT NULL,
	"non_striker_id" text NOT NULL,
	"bowler_id" text,
	"last_over_bowler_id" text,
	"next_batter_order" smallint DEFAULT 3 NOT NULL,
	"last_seq" bigint DEFAULT 0 NOT NULL,
	"rng_state" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_state_innings_check" CHECK ("match_state"."innings" IN (1, 2)),
	CONSTRAINT "match_state_runs_check" CHECK ("match_state"."runs" >= 0 AND "match_state"."wickets" BETWEEN 0 AND 10 AND "match_state"."legal_balls" >= 0),
	CONSTRAINT "match_state_over_check" CHECK ("match_state"."last_ball_over" >= -1),
	CONSTRAINT "match_state_target_check" CHECK (("match_state"."innings" = 1) = ("match_state"."target" IS NULL)),
	CONSTRAINT "match_state_teams_check" CHECK ("match_state"."batting_team_id" <> "match_state"."bowling_team_id"),
	CONSTRAINT "match_state_batters_check" CHECK ("match_state"."striker_id" <> "match_state"."non_striker_id")
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"team_a_id" text NOT NULL,
	"team_b_id" text NOT NULL,
	"overs_per_innings" smallint DEFAULT 20 NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"last_seq" bigint DEFAULT 0 NOT NULL,
	"game_no" integer DEFAULT 1 NOT NULL,
	"leader_epoch" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matches_id_check" CHECK ("matches"."id" ~ '^[a-z0-9-]{1,32}$'),
	CONSTRAINT "matches_teams_check" CHECK ("matches"."team_a_id" <> "matches"."team_b_id"),
	CONSTRAINT "matches_overs_check" CHECK ("matches"."overs_per_innings" BETWEEN 1 AND 50),
	CONSTRAINT "matches_status_check" CHECK ("matches"."status" IN ('scheduled', 'live', 'paused', 'completed')),
	CONSTRAINT "matches_last_seq_check" CHECK ("matches"."last_seq" >= 0),
	CONSTRAINT "matches_game_no_check" CHECK ("matches"."game_no" >= 1)
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"batting_order" smallint NOT NULL,
	"bowls" boolean DEFAULT false NOT NULL,
	CONSTRAINT "players_team_order_key" UNIQUE("team_id","batting_order"),
	CONSTRAINT "players_role_check" CHECK ("players"."role" IN ('bat', 'bowl', 'all', 'wk')),
	CONSTRAINT "players_batting_order_check" CHECK ("players"."batting_order" BETWEEN 1 AND 11)
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" text NOT NULL,
	"game_no" integer NOT NULL,
	"innings" smallint NOT NULL,
	"over" smallint NOT NULL,
	"bucket" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"points" smallint,
	"actual_runs" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "predictions_one_per_over_key" UNIQUE("user_id","match_id","game_no","innings","over"),
	CONSTRAINT "predictions_innings_check" CHECK ("predictions"."innings" IN (1, 2) AND "predictions"."over" >= 0),
	CONSTRAINT "predictions_bucket_check" CHECK ("predictions"."bucket" IN ('0-5', '6-10', '11+')),
	CONSTRAINT "predictions_status_check" CHECK ("predictions"."status" IN ('open', 'scored', 'void')),
	CONSTRAINT "predictions_points_check" CHECK (("predictions"."status" = 'scored') = ("predictions"."points" IS NOT NULL) AND ("predictions"."points" IS NULL OR "predictions"."points" IN (0, 3, 10))),
	CONSTRAINT "predictions_resolved_check" CHECK (("predictions"."status" = 'open') = ("predictions"."resolved_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error_at" timestamp with time zone,
	CONSTRAINT "push_subscriptions_endpoint_key" UNIQUE("endpoint"),
	CONSTRAINT "push_subscriptions_endpoint_check" CHECK ("push_subscriptions"."endpoint" ~ '^https://' AND char_length("push_subscriptions"."endpoint") <= 1024)
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	CONSTRAINT "teams_id_check" CHECK ("teams"."id" ~ '^[A-Z]{2,4}$'),
	CONSTRAINT "teams_short_name_check" CHECK (char_length("teams"."short_name") BETWEEN 2 AND 4)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" "citext" NOT NULL,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'fan' NOT NULL,
	"token_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_key" UNIQUE("email"),
	CONSTRAINT "users_token_version_check" CHECK ("users"."token_version" >= 0),
	CONSTRAINT "users_email_check" CHECK ("users"."email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length("users"."email") <= 254),
	CONSTRAINT "users_name_check" CHECK (char_length(btrim("users"."name")) BETWEEN 1 AND 50),
	CONSTRAINT "users_role_check" CHECK ("users"."role" IN ('fan', 'admin')),
	CONSTRAINT "users_password_hash_check" CHECK ("users"."password_hash" LIKE '$2%' AND char_length("users"."password_hash") = 60)
);
--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_batting_team_id_teams_id_fk" FOREIGN KEY ("batting_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_striker_id_players_id_fk" FOREIGN KEY ("striker_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_non_striker_id_players_id_fk" FOREIGN KEY ("non_striker_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_bowler_id_players_id_fk" FOREIGN KEY ("bowler_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_player_out_id_players_id_fk" FOREIGN KEY ("player_out_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_fielder_id_players_id_fk" FOREIGN KEY ("fielder_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_batting_team_id_teams_id_fk" FOREIGN KEY ("batting_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_bowling_team_id_teams_id_fk" FOREIGN KEY ("bowling_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_striker_id_players_id_fk" FOREIGN KEY ("striker_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_non_striker_id_players_id_fk" FOREIGN KEY ("non_striker_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_bowler_id_players_id_fk" FOREIGN KEY ("bowler_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_last_over_bowler_id_players_id_fk" FOREIGN KEY ("last_over_bowler_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_team_a_id_teams_id_fk" FOREIGN KEY ("team_a_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_team_b_id_teams_id_fk" FOREIGN KEY ("team_b_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "balls_over_idx" ON "balls" USING btree ("match_id","game_no","innings","over");--> statement-breakpoint
CREATE INDEX "balls_wickets_idx" ON "balls" USING btree ("match_id","game_no","innings","seq") WHERE "balls"."wicket_kind" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "balls_created_brin" ON "balls" USING brin ("created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_feed_idx" ON "chat_messages" USING btree ("match_id","id" DESC NULLS LAST) WHERE "chat_messages"."status" = 'visible';--> statement-breakpoint
CREATE INDEX "chat_messages_user_idx" ON "chat_messages" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "predictions_open_over_idx" ON "predictions" USING btree ("match_id","game_no","innings","over") WHERE "predictions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "push_subscriptions_user_idx" ON "push_subscriptions" USING btree ("user_id");