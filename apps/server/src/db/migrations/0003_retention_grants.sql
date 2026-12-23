-- DATABASE.md §9.3: the retention job (db/retention.ts, off unless RETENTION_ENABLED) deletes
-- old chat and the innings summaries of games whose balls it prunes.
GRANT DELETE ON chat_messages, innings_summaries TO krikbuzz_app;
