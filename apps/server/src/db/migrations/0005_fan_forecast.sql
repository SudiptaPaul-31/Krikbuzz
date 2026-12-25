CREATE TABLE "forecasts" (
	"match_id" text NOT NULL,
	"game_no" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecasts_pkey" PRIMARY KEY("match_id","game_no","user_id"),
	CONSTRAINT "forecasts_game_check" CHECK ("forecasts"."game_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "forecasts" ADD CONSTRAINT "forecasts_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecasts" ADD CONSTRAINT "forecasts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecasts" ADD CONSTRAINT "forecasts_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecasts_tally_idx" ON "forecasts" USING btree ("match_id","game_no","team_id");--> statement-breakpoint
-- DATABASE.md §8.1: the app reads, casts and changes votes; retention deletes old games' votes.
-- The AI role never reads them (votes are about users).
GRANT SELECT, INSERT, UPDATE, DELETE ON forecasts TO krikbuzz_app;
