-- DATABASE.md §4 (triggers, storage parameters, the covering index), §8.1 (grants), §10.3
-- (autovacuum). The roles themselves are created outside migrations: infra/postgres/init.sql
-- locally, SETUP.md §7.3 in production.

CREATE TRIGGER users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER chat_messages_touch BEFORE UPDATE ON chat_messages
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
--> statement-breakpoint

-- Leaderboard fallback: index-only scan for SUM(points). Drizzle cannot express INCLUDE.
CREATE INDEX predictions_scored_idx ON predictions (match_id, user_id)
  INCLUDE (points, game_no, created_at)
  WHERE status = 'scored';
--> statement-breakpoint

-- Single-row tables updated every ball: room on each page keeps the updates HOT.
ALTER TABLE matches SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 5000);
--> statement-breakpoint
ALTER TABLE match_state SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 5000);
--> statement-breakpoint
-- Room for the later commentary UPDATE to stay HOT; fresh visibility map for index-only scans.
ALTER TABLE balls SET (fillfactor = 90, autovacuum_vacuum_insert_scale_factor = 0.05);
--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO krikbuzz_app, krikbuzz_ai_ro;
--> statement-breakpoint
GRANT SELECT ON teams, players TO krikbuzz_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON users, matches, match_state, balls, predictions,
  chat_messages, innings_summaries, push_subscriptions TO krikbuzz_app;
--> statement-breakpoint
-- Account deletion, dead push endpoints, retention.
GRANT DELETE ON users, push_subscriptions, balls TO krikbuzz_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION bucket_for(integer), bucket_rank(text), bucket_points(text, text)
  TO krikbuzz_app, krikbuzz_ai_ro;
--> statement-breakpoint
-- Read-only facts for Ask and summaries. No access to users, predictions, chat_messages or
-- push_subscriptions.
GRANT SELECT ON teams, players, matches, match_state, balls, innings_summaries TO krikbuzz_ai_ro;
