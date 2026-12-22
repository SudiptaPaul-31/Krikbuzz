-- Local only: runs once when the Docker Postgres volume is first created (SETUP.md §4.1).
-- Creates the three roles from DATABASE.md §8.1 and the database. Table grants live in the
-- migrations so they stay in step with the schema. These passwords are for local Docker only.
CREATE ROLE krikbuzz_migrate LOGIN PASSWORD 'migrate_local' CREATEROLE;
CREATE ROLE krikbuzz_app     LOGIN PASSWORD 'app_local';
CREATE ROLE krikbuzz_ai_ro   LOGIN PASSWORD 'ai_ro_local';

CREATE DATABASE krikbuzz OWNER krikbuzz_migrate;
\connect krikbuzz
ALTER SCHEMA public OWNER TO krikbuzz_migrate;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

ALTER ROLE krikbuzz_app   SET statement_timeout = '5s';
ALTER ROLE krikbuzz_app   SET lock_timeout = '2s';
ALTER ROLE krikbuzz_app   SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE krikbuzz_ai_ro SET statement_timeout = '2s';
ALTER ROLE krikbuzz_ai_ro SET default_transaction_read_only = on;
