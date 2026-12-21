# Krikbuzz Live — Database

The data layer of Krikbuzz Live: the PostgreSQL schema, the queries that touch it on the hot
paths, how concurrency is made safe, the Redis projections built on top, and how the data is
migrated, secured, backed up and grown. It builds on [PRD.md](PRD.md) (contracts and rules) and
[ARCHITECTURE.md](ARCHITECTURE.md) (runtime and code structure).

**This file is the authoritative schema.** `apps/server/src/db/schema.ts` and the migrations must
match the DDL in §4. A schema change updates this file in the same commit.

---

## 1. Design principles

1. **Balls are an append-only ledger.** Every delivery is one immutable row (only `commentary` is filled in later). Scores, scorecards, leaderboards and AI answers are derived from it.
2. **Invariants live in the database.** Uniqueness, the over lock, enum values, run limits and cross-column rules are constraints, so no code path, instance count or race can violate them.
3. **One writer per match, serialised by row locks.** The ball transaction locks the `matches` row (seq allocator and leader fence) and the `match_state` row. Everything that must be ordered with balls synchronises on those two rows.
4. **Snapshots are caches with a known rebuild path.** `match_state`, `balls.score` and every Redis key can be recomputed from `balls` + `predictions`.
5. **Hot paths are single indexed statements.** Replay, prediction insert, over scoring and chat pages each run as one statement on a purpose-built index.
6. **Least privilege.** Three database roles; the AI tools connect with a read-only role that cannot see users or chat.
7. **Boring types.** `text` + `CHECK` instead of Postgres enums (easier to migrate), `bigint` for sequences, `timestamptz` everywhere, UUID v7 primary keys (time-ordered, so inserts stay index-friendly and ids double as pagination cursors).

---

## 2. Entity-relationship model

```mermaid
erDiagram
  teams ||--o{ players : has
  teams ||--o{ matches : "team_a / team_b"
  matches ||--|| match_state : "live snapshot"
  matches ||--o{ balls : "ledger (seq)"
  players ||--o{ balls : "striker / non-striker / bowler / out / fielder"
  matches ||--o{ predictions : ""
  users ||--o{ predictions : makes
  matches ||--o{ chat_messages : ""
  users ||--o{ chat_messages : writes
  matches ||--o{ innings_summaries : ""
  users ||--o{ push_subscriptions : owns
```

| Table | Kind | Write pattern | Size by 31 Jan 2027 |
|---|---|---|---|
| `teams`, `players` | Reference | Seed only | 2 / 22 rows |
| `matches` | Config + seq allocator | 1 update per ball | 1 row |
| `match_state` | Snapshot | 1 update per ball | 1 row |
| `balls` | Append-only ledger | 1 insert per 2.5 s, 1 commentary update | ~1.42 M rows |
| `predictions` | Transactional | Bursts at each over start; 1 bulk update per over | Depends on fans; ~50k–500k |
| `chat_messages` | Append + rare status update | Up to 0.5 msg/s per user | ~100k–1 M |
| `innings_summaries` | Derived | 1 insert per innings | ~11k rows |
| `users`, `push_subscriptions` | Account data | Rare | Thousands |

---

## 3. Conventions

| Item | Rule |
|---|---|
| Naming | `snake_case`, plural table names, `<table>_<cols>_idx` / `_key` / `_check` |
| Primary keys | UUID v7 generated in the app (`uuidv7()` from the `uuidv7` package) for user-created rows; natural keys for reference data (`teams.id = 'KOL'`, `players.id = 'p7'`, `matches.id = 'demo'`); composite `(match_id, seq)` for balls |
| Time | `timestamptz NOT NULL DEFAULT now()`; app and DB both in UTC; the client formats to IST |
| Enums | `text` with a named `CHECK`; values mirrored in `packages/shared/src/schemas/common.ts` |
| Money / scores | Integer types only; run rate is computed, never stored as float except inside `balls.score` for the wire |
| Nullability | `NOT NULL` unless absence means something (e.g. `target` before the chase) |
| Foreign keys | Always declared; `ON DELETE CASCADE` only where the child is meaningless without the parent (predictions, push subscriptions) |
| Soft delete | None. Chat uses `status` (`removed`) because moderation is a state, not a deletion |
| JSON | Only `balls.score` (wire snapshot) and `innings_summaries.highlights` (array of 3 strings); both validated by `CHECK` on shape |

---

## 4. Schema (DDL)

Migration `0001_init.sql`. Drizzle generates the tables; functions, roles and storage parameters
live in hand-written custom migrations (`drizzle-kit generate --custom`), shown inline here for
completeness.

### 4.1 Extensions and helper functions

```sql
CREATE EXTENSION IF NOT EXISTS citext;

-- Prediction bucket for a number of runs in an over (PRD §9).
CREATE FUNCTION bucket_for(runs integer) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN runs <= 5 THEN '0-5' WHEN runs <= 10 THEN '6-10' ELSE '11+' END
$$;

CREATE FUNCTION bucket_rank(bucket text) RETURNS smallint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 WHEN '11+' THEN 2 END::smallint
$$;

-- 10 for the exact bucket, 3 for an adjacent bucket, else 0.
CREATE FUNCTION bucket_points(predicted text, actual text) RETURNS smallint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE abs(bucket_rank(predicted) - bucket_rank(actual))
           WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END::smallint
$$;

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
```

The same bucket logic exists in `packages/shared/src/predictions/buckets.ts`; a unit test runs both over runs 0–36 and asserts they agree.

### 4.2 Accounts

```sql
CREATE TABLE users (
  id            uuid        PRIMARY KEY,
  email         citext      NOT NULL,
  password_hash text        NOT NULL,
  name          text        NOT NULL,
  role          text        NOT NULL DEFAULT 'fan',
  token_version integer     NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_token_version_check CHECK (token_version >= 0),
  CONSTRAINT users_email_key        UNIQUE (email),
  CONSTRAINT users_email_check      CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(email) <= 254),
  CONSTRAINT users_name_check       CHECK (char_length(btrim(name)) BETWEEN 1 AND 50),
  CONSTRAINT users_role_check       CHECK (role IN ('fan', 'admin')),
  CONSTRAINT users_password_hash_check CHECK (password_hash LIKE '$2%' AND char_length(password_hash) = 60)
);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE push_subscriptions (
  id            uuid        PRIMARY KEY,
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint      text        NOT NULL,
  p256dh        text        NOT NULL,
  auth          text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_error_at timestamptz NULL,
  CONSTRAINT push_subscriptions_endpoint_key   UNIQUE (endpoint),
  CONSTRAINT push_subscriptions_endpoint_check CHECK (endpoint ~ '^https://' AND char_length(endpoint) <= 1024)
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);
```

- `citext` makes `A@x.com` and `a@x.com` the same account at the constraint level; the API also lowercases.
- The `password_hash` check guarantees a bcrypt hash is stored, never a plaintext password by mistake.
- `role` defaults to `fan`; the signup insert never names the column (PRD §13).
- `token_version` is copied into each token's `ver` claim; bumping it revokes every token the user holds (password change, sign out everywhere). See AUTHENTICATION.md §5.3.
- Deleting a user cascades to predictions and push subscriptions; the service first sets `author_name = 'Deleted fan'` on their chat messages, whose `user_id` becomes NULL (AUTHENTICATION.md §8.4).

### 4.3 Reference data

```sql
CREATE TABLE teams (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  short_name text NOT NULL,
  CONSTRAINT teams_id_check         CHECK (id ~ '^[A-Z]{2,4}$'),
  CONSTRAINT teams_short_name_check CHECK (char_length(short_name) BETWEEN 2 AND 4)
);

CREATE TABLE players (
  id            text     PRIMARY KEY,
  team_id       text     NOT NULL REFERENCES teams(id),
  name          text     NOT NULL,
  role          text     NOT NULL,
  batting_order smallint NOT NULL,
  bowls         boolean  NOT NULL DEFAULT false,
  CONSTRAINT players_role_check          CHECK (role IN ('bat', 'bowl', 'all', 'wk')),
  CONSTRAINT players_batting_order_check CHECK (batting_order BETWEEN 1 AND 11),
  CONSTRAINT players_team_order_key      UNIQUE (team_id, batting_order)
);
```

Players are fictional (PRD §5). Each team has exactly 5 rows with `bowls = true`; the seed asserts it. The roster is static, so the server caches `players` in memory at boot and the ball mapper never joins it.

### 4.4 Match, live snapshot and the ball ledger

```sql
CREATE TABLE matches (
  id                text        PRIMARY KEY,
  title             text        NOT NULL,
  team_a_id         text        NOT NULL REFERENCES teams(id),
  team_b_id         text        NOT NULL REFERENCES teams(id),
  overs_per_innings smallint    NOT NULL DEFAULT 20,
  status            text        NOT NULL DEFAULT 'live',
  last_seq          bigint      NOT NULL DEFAULT 0,
  game_no           integer     NOT NULL DEFAULT 1,
  leader_epoch      bigint      NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT matches_id_check      CHECK (id ~ '^[a-z0-9-]{1,32}$'),
  CONSTRAINT matches_teams_check   CHECK (team_a_id <> team_b_id),
  CONSTRAINT matches_overs_check   CHECK (overs_per_innings BETWEEN 1 AND 50),
  CONSTRAINT matches_status_check  CHECK (status IN ('scheduled', 'live', 'paused', 'completed')),
  CONSTRAINT matches_last_seq_check CHECK (last_seq >= 0),
  CONSTRAINT matches_game_no_check CHECK (game_no >= 1)
) WITH (fillfactor = 50);

CREATE TABLE match_state (
  match_id            text        PRIMARY KEY REFERENCES matches(id),
  game_no             integer     NOT NULL,
  innings             smallint    NOT NULL,
  batting_team_id     text        NOT NULL REFERENCES teams(id),
  bowling_team_id     text        NOT NULL REFERENCES teams(id),
  runs                integer     NOT NULL DEFAULT 0,
  wickets             smallint    NOT NULL DEFAULT 0,
  legal_balls         smallint    NOT NULL DEFAULT 0,
  last_ball_over      smallint    NOT NULL DEFAULT -1,   -- over of the latest delivery this innings; -1 = none yet
  target              integer     NULL,
  striker_id          text        NOT NULL REFERENCES players(id),
  non_striker_id      text        NOT NULL REFERENCES players(id),
  bowler_id           text        NULL REFERENCES players(id),
  last_over_bowler_id text        NULL REFERENCES players(id),
  next_batter_order   smallint    NOT NULL DEFAULT 3,
  last_seq            bigint      NOT NULL DEFAULT 0,
  rng_state           bigint      NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT match_state_innings_check  CHECK (innings IN (1, 2)),
  CONSTRAINT match_state_runs_check     CHECK (runs >= 0 AND wickets BETWEEN 0 AND 10 AND legal_balls >= 0),
  CONSTRAINT match_state_over_check     CHECK (last_ball_over >= -1),
  CONSTRAINT match_state_target_check   CHECK ((innings = 1) = (target IS NULL)),
  CONSTRAINT match_state_teams_check    CHECK (batting_team_id <> bowling_team_id),
  CONSTRAINT match_state_batters_check  CHECK (striker_id <> non_striker_id)
) WITH (fillfactor = 50);

CREATE TABLE balls (
  match_id          text        NOT NULL REFERENCES matches(id),
  seq               bigint      NOT NULL,
  game_no           integer     NOT NULL,
  innings           smallint    NOT NULL,
  over              smallint    NOT NULL,          -- 0-based
  legal_in_over     smallint    NOT NULL,          -- legal balls in this over including this one (0–6)
  delivery_in_over  smallint    NOT NULL,          -- every delivery in this over including extras (1-based)
  batting_team_id   text        NOT NULL REFERENCES teams(id),
  striker_id        text        NOT NULL REFERENCES players(id),
  non_striker_id    text        NOT NULL REFERENCES players(id),
  bowler_id         text        NOT NULL REFERENCES players(id),
  runs_bat          smallint    NOT NULL DEFAULT 0,
  extra_type        text        NOT NULL DEFAULT 'none',
  extra_runs        smallint    NOT NULL DEFAULT 0,
  is_legal          boolean     NOT NULL,
  total_runs        smallint    GENERATED ALWAYS AS (runs_bat + extra_runs) STORED,
  wicket_kind       text        NULL,
  player_out_id     text        NULL REFERENCES players(id),
  fielder_id        text        NULL REFERENCES players(id),
  score             jsonb       NOT NULL,          -- scoreboard after this ball, exactly the wire `score`
  commentary        text        NULL,
  commentary_source text        NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT balls_pkey PRIMARY KEY (match_id, seq),
  CONSTRAINT balls_seq_check          CHECK (seq > 0),
  CONSTRAINT balls_innings_check      CHECK (innings IN (1, 2)),
  CONSTRAINT balls_position_check     CHECK (over >= 0 AND legal_in_over BETWEEN 0 AND 6 AND delivery_in_over >= 1),
  CONSTRAINT balls_runs_check         CHECK (runs_bat BETWEEN 0 AND 7 AND extra_runs BETWEEN 0 AND 7),
  CONSTRAINT balls_extra_type_check   CHECK (extra_type IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')),
  CONSTRAINT balls_legal_check        CHECK (is_legal = (extra_type NOT IN ('wide', 'no_ball'))),
  CONSTRAINT balls_extra_runs_check   CHECK (
       (extra_type = 'none'               AND extra_runs = 0)
    OR (extra_type IN ('wide', 'no_ball') AND extra_runs >= 1)
    OR (extra_type IN ('bye', 'leg_bye')  AND extra_runs >= 1 AND runs_bat = 0)),
  CONSTRAINT balls_wide_bat_check     CHECK (extra_type <> 'wide' OR runs_bat = 0),
  CONSTRAINT balls_wicket_kind_check  CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')),
  CONSTRAINT balls_wicket_check       CHECK ((wicket_kind IS NULL) = (player_out_id IS NULL)),
  CONSTRAINT balls_wicket_wide_check  CHECK (extra_type <> 'wide' OR wicket_kind IS NULL OR wicket_kind IN ('run_out', 'stumped', 'hit_wicket')),
  CONSTRAINT balls_score_check        CHECK (jsonb_typeof(score) = 'object' AND score ?& ARRAY['runs', 'wickets', 'overs', 'runRate']),
  CONSTRAINT balls_commentary_check   CHECK ((commentary IS NULL) = (commentary_source IS NULL)
                                             AND (commentary IS NULL OR char_length(commentary) <= 280)
                                             AND (commentary_source IS NULL OR commentary_source IN ('llm', 'template')))
) WITH (fillfactor = 90);

CREATE INDEX balls_over_idx    ON balls (match_id, game_no, innings, over);
CREATE INDEX balls_wickets_idx ON balls (match_id, game_no, innings, seq) WHERE wicket_kind IS NOT NULL;
CREATE INDEX balls_created_brin ON balls USING brin (created_at);
```

Design notes:

- **`seq` is allocated from `matches.last_seq`, not a Postgres `SEQUENCE`.** Sequences are non-transactional and leave gaps on rollback; the PRD requires gap-free, strictly increasing `seq`, which only a row-locked counter inside the ball transaction gives.
- **Wicket as columns, not `jsonb`.** The PRD sketches `wicket jsonb`; columns let `CHECK`s enforce valid combinations and let the AI tools aggregate wickets with plain indexed SQL. The wire shape is still `wicket: {kind, playerOut, fielder} | null`, assembled by `balls/mapper.ts`.
- **`total_runs` is a generated column,** so it can never disagree with its parts.
- **`score` jsonb** is denormalised on purpose: replay returns each ball with the scoreboard after it without recomputing (PRD §5). Its exact shape: `{runs, wickets, overs, runRate, target?, requiredRate?}`.
- **Display mapping:** wire `over` = `over`, wire `ball` = `legal_in_over` for legal deliveries and `legal_in_over + 1` for wides and no-balls (the ball still to be bowled, as scorers write it), `display` = `"{over}.{ball}"`.
- **`fillfactor = 90` on `balls`** leaves room on each page so the later `commentary` update is a HOT update (no index churn, since `commentary` is not indexed). `fillfactor = 50` on the two single-row tables that are updated every 2.5 s keeps those updates HOT too.
- **BRIN on `created_at`** is a few KB and makes the retention delete (§9.3) cheap without a B-tree on a write-heavy table.

### 4.5 Predictions

```sql
CREATE TABLE predictions (
  id          uuid        PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id    text        NOT NULL REFERENCES matches(id),
  game_no     integer     NOT NULL,
  innings     smallint    NOT NULL,
  over        smallint    NOT NULL,
  bucket      text        NOT NULL,
  status      text        NOT NULL DEFAULT 'open',
  points      smallint    NULL,
  actual_runs smallint    NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz NULL,
  CONSTRAINT predictions_one_per_over_key UNIQUE (user_id, match_id, game_no, innings, over),
  CONSTRAINT predictions_innings_check    CHECK (innings IN (1, 2) AND over >= 0),
  CONSTRAINT predictions_bucket_check     CHECK (bucket IN ('0-5', '6-10', '11+')),
  CONSTRAINT predictions_status_check     CHECK (status IN ('open', 'scored', 'void')),
  CONSTRAINT predictions_points_check     CHECK ((status = 'scored') = (points IS NOT NULL) AND (points IS NULL OR points IN (0, 3, 10))),
  CONSTRAINT predictions_resolved_check   CHECK ((status = 'open') = (resolved_at IS NULL))
);

CREATE INDEX predictions_open_over_idx ON predictions (match_id, game_no, innings, over)
  WHERE status = 'open';
CREATE INDEX predictions_scored_idx ON predictions (match_id, user_id)
  INCLUDE (points, game_no, created_at)
  WHERE status = 'scored';
```

- The unique key doubles as the index for `GET /predictions/me` (`user_id, match_id` prefix).
- `locked` from the PRD lifecycle is **derived, not stored**: an `open` prediction is locked once its over has a ball. Storing it would mean a write per prediction at every over start.
- `predictions_open_over_idx` is partial, so it only ever holds the few hundred open rows; the over-end `UPDATE` touches exactly those.

### 4.6 Chat

```sql
CREATE TABLE chat_messages (
  id                  uuid        PRIMARY KEY,          -- UUID v7: time-ordered, used as the page cursor
  match_id            text        NOT NULL REFERENCES matches(id),
  user_id             uuid        NULL REFERENCES users(id) ON DELETE SET NULL,
  author_name         text        NOT NULL,             -- snapshot at send time
  text                text        NOT NULL,
  status              text        NOT NULL DEFAULT 'visible',
  moderation_category text        NULL,
  moderation_source   text        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_messages_text_check     CHECK (char_length(text) BETWEEN 1 AND 280),
  CONSTRAINT chat_messages_status_check   CHECK (status IN ('visible', 'blocked', 'removed')),
  CONSTRAINT chat_messages_category_check CHECK (moderation_category IS NULL
    OR moderation_category IN ('ok', 'abuse', 'hate', 'sexual', 'threat', 'spam', 'pii', 'link')),
  CONSTRAINT chat_messages_source_check   CHECK (moderation_source IN ('local', 'llm', 'llm_async'))
);
CREATE TRIGGER chat_messages_touch BEFORE UPDATE ON chat_messages FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE INDEX chat_messages_feed_idx ON chat_messages (match_id, id DESC) WHERE status = 'visible';
CREATE INDEX chat_messages_user_idx ON chat_messages (user_id, created_at DESC);
```

- `author_name` is copied at send time so the chat history does not need a join and survives account deletion (`user_id` becomes `NULL`).
- Blocked messages are kept for audit but never enter the partial feed index, so they cost nothing on reads.

### 4.7 AI output

```sql
CREATE TABLE innings_summaries (
  match_id   text        NOT NULL REFERENCES matches(id),
  game_no    integer     NOT NULL,
  innings    smallint    NOT NULL,
  summary    text        NOT NULL,
  highlights jsonb       NOT NULL,
  source     text        NOT NULL,
  as_of_seq  bigint      NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT innings_summaries_pkey PRIMARY KEY (match_id, game_no, innings),
  CONSTRAINT innings_summaries_innings_check    CHECK (innings IN (1, 2)),
  CONSTRAINT innings_summaries_summary_check    CHECK (char_length(summary) BETWEEN 1 AND 1200),
  CONSTRAINT innings_summaries_highlights_check CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3),
  CONSTRAINT innings_summaries_source_check     CHECK (source IN ('llm', 'template'))
);
```

The primary key makes summary generation idempotent: a retried job does `INSERT … ON CONFLICT DO NOTHING`.

### 4.8 Index inventory

| Index | Serves | Why this shape |
|---|---|---|
| `balls_pkey (match_id, seq)` | Replay, `/balls?since`, commentary update, gap fill | Range scan in `seq` order, no sort |
| `balls_over_idx (match_id, game_no, innings, over)` | Over lock check, over totals, AI tools, scorecard by innings | Every per-game aggregate filters on this prefix |
| `balls_wickets_idx … WHERE wicket_kind IS NOT NULL` | Fall of wickets, partnerships, bowler wickets | Tiny partial index (≈ 5% of rows) |
| `balls_created_brin` | Retention deletes | Cheap on an append-only table |
| `predictions_one_per_over_key` | Duplicate guard, `/predictions/me` | Constraint and lookup in one |
| `predictions_open_over_idx` (partial) | Over scoring and voiding | Holds only open rows |
| `predictions_scored_idx` (partial, covering) | Leaderboard fallback | Index-only scan for `SUM(points)` |
| `chat_messages_feed_idx` (partial) | `GET /chat?before=` | Keyset page in one index scan |
| `users_email_key` | Login, signup 409 | |
| `push_subscriptions_endpoint_key` | Upsert on subscribe | |

No other indexes. Every new index needs a query in §5 that uses it and an `EXPLAIN` in the PR.

---

## 5. Hot-path queries

All queries are parameterised (Drizzle `sql` template or query builder). Statement shapes are
fixed here; code must not drift from them without updating this section.

### 5.1 The ball transaction (leader only, every 2.5 s)

Isolation: `READ COMMITTED`. Ordering is provided by row locks, always taken in the same order
(`matches` → `match_state` → `predictions`), so it cannot deadlock with anything else.

```sql
BEGIN;

-- 1. Fence + allocate seq. Locks the matches row until COMMIT.
UPDATE matches
   SET last_seq = last_seq + 1, updated_at = now()
 WHERE id = $match AND leader_epoch = $epoch
RETURNING last_seq AS seq, game_no;
-- 0 rows → ROLLBACK; this instance is no longer leader.

-- 2. Lock the snapshot. Prediction inserts wait on this lock (§5.3).
SELECT * FROM match_state WHERE match_id = $match FOR UPDATE;

-- 3. App runs applyBall(state, delivery) from packages/shared.

-- 4. Append the ball.
INSERT INTO balls (match_id, seq, game_no, innings, over, legal_in_over, delivery_in_over,
                   batting_team_id, striker_id, non_striker_id, bowler_id,
                   runs_bat, extra_type, extra_runs, is_legal,
                   wicket_kind, player_out_id, fielder_id, score)
VALUES ($match, $seq, $game, $inn, $over, $legal_in_over, $delivery_in_over,
        $bat_team, $striker, $non_striker, $bowler,
        $runs_bat, $extra_type, $extra_runs, $is_legal,
        $wicket_kind, $player_out, $fielder, $score);

-- 5. Move the snapshot (includes last_ball_over = $over, last_seq = $seq).
UPDATE match_state SET … WHERE match_id = $match;

-- 6a. Only when this ball completes an over: score it.
WITH o AS (
  SELECT COALESCE(sum(total_runs), 0)::int AS runs
    FROM balls
   WHERE match_id = $match AND game_no = $game AND innings = $inn AND over = $over
)
UPDATE predictions p
   SET status = 'scored',
       actual_runs = o.runs,
       points = bucket_points(p.bucket, bucket_for(o.runs)),
       resolved_at = now()
  FROM o
 WHERE p.match_id = $match AND p.game_no = $game AND p.innings = $inn AND p.over = $over
   AND p.status = 'open'
RETURNING p.user_id, p.points, o.runs;

-- 6b. Only when this ball ends the innings: void everything still open in it
--     (the over in progress if it ended mid-over, and any later overs).
UPDATE predictions
   SET status = 'void', resolved_at = now()
 WHERE match_id = $match AND game_no = $game AND innings = $inn AND status = 'open';

-- 6c. Only when this ball ends the game: start the next loop.
UPDATE matches SET game_no = game_no + 1 WHERE id = $match;
UPDATE match_state SET game_no = game_no + 1, innings = 1, runs = 0, wickets = 0, legal_balls = 0,
       last_ball_over = -1, target = NULL, … WHERE match_id = $match;

COMMIT;
-- Only now: publish the ball and derived events (ARCHITECTURE §7.1).
```

Runs in an over include all extras (PRD §9). Step 6a runs before 6b, so an over completed by the
innings' last ball is scored, not voided. The returned rows from 6a feed the Redis leaderboard
projection and the personal `prediction_result` messages.

### 5.2 Replay and `/balls?since`

```sql
SELECT match_id, seq, game_no, innings, over, legal_in_over, is_legal,
       striker_id, non_striker_id, bowler_id, runs_bat, extra_type, extra_runs,
       wicket_kind, player_out_id, fielder_id, score, commentary, commentary_source, created_at
  FROM balls
 WHERE match_id = $match AND seq > $since
 ORDER BY seq
 LIMIT $limit;            -- 500 per page in the hub, ≤ 5000 on REST
```

Index range scan on the primary key. Player names come from the in-memory roster. REST adds
`nextSince` when `limit` rows came back; `truncatedBefore` is returned when retention is on and
`$since < (SELECT min(seq) FROM balls WHERE match_id = $match)`.

### 5.3 Prediction insert (the over lock)

The PRD's statement (`INSERT … WHERE NOT EXISTS (ball in this over)`) has a gap under
`READ COMMITTED`: its snapshot is taken when the statement starts, so a ball transaction that
commits a few milliseconds later is invisible to it. The insert would then succeed even though
the over had already started and the ball could already be on fans' screens.

The insert therefore synchronises on the same row the ball transaction locks:

```sql
WITH s AS (
  SELECT game_no, innings, last_ball_over
    FROM match_state
   WHERE match_id = $match
     FOR SHARE                         -- waits for an in-flight ball transaction, then sees its result
)
INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket)
SELECT $id, $user, $match, s.game_no, $innings, $over, $bucket
  FROM s
 WHERE ($innings = s.innings     AND $over > s.last_ball_over)   -- a later over of this innings
    OR ($innings = s.innings + 1 AND $over = 0)                  -- first over of the next innings
RETURNING *;
```

| Outcome | Meaning | API |
|---|---|---|
| 1 row | Accepted | 201 |
| 0 rows | Over already started (or not a valid target) | 409 `OVER_LOCKED` |
| SQLSTATE `23505` on `predictions_one_per_over_key` | Already predicted | 409 `PREDICTION_EXISTS` |

Why it is correct: `FOR SHARE` conflicts with the ball transaction's `FOR UPDATE`. If a ball is
being written, the insert waits for it to commit and then reads the **new** row version (Postgres
re-reads locked rows under `READ COMMITTED`), so it sees the new `last_ball_over`. If the insert
gets the lock first, the ball waits for it. Either the prediction is committed before the ball
exists, or it is rejected; there is no third case. Shared locks do not block each other, so a
burst of predictions runs in parallel and only queues behind the ball for its few milliseconds.

The service validates `$over < overs_per_innings` and `$innings ∈ {1, 2}` before running it, so
bad input is a 400, not a 409. The concurrency test fires 50 inserts across the lock instant and
asserts every accepted row has `created_at` before the first ball's commit.

### 5.4 Leaderboard (Postgres fallback and Redis rebuild)

```sql
SELECT p.user_id,
       u.name,
       sum(p.points)::int                         AS points,
       count(*) FILTER (WHERE p.points = 10)::int AS exact,
       count(*) FILTER (WHERE p.points = 3)::int  AS near,
       min(p.created_at)                          AS first_at
  FROM predictions p
  JOIN users u ON u.id = p.user_id
 WHERE p.match_id = $match
   AND p.status = 'scored'
   AND ($game::int IS NULL OR p.game_no = $game)   -- scope=game
 GROUP BY p.user_id, u.name
 ORDER BY points DESC, exact DESC, first_at ASC
 LIMIT 20;
```

`predictions_scored_idx` covers the scan. `me` uses the same query filtered to one user plus a
`count(*)` of users with more points for the rank.

### 5.5 Chat page

```sql
SELECT id, author_name, text, created_at
  FROM chat_messages
 WHERE match_id = $match AND status = 'visible'
   AND ($before::uuid IS NULL OR id < $before)
 ORDER BY id DESC
 LIMIT 50;
```

Keyset pagination on the UUID v7 id: constant cost on any page, no `OFFSET`.

### 5.6 Commentary write-back

```sql
UPDATE balls SET commentary = $text, commentary_source = $source
 WHERE match_id = $match AND seq = $seq AND commentary IS NULL;
```

`commentary IS NULL` makes it idempotent and first-writer-wins if a job is retried after a leader change.

### 5.7 Ask-the-match tools (read-only role)

Every tool filters to the current game and to `seq <= $as_of` so all facts in one answer come
from the same instant. Examples:

```sql
-- get_top_batters(n, innings?)
SELECT striker_id                                         AS player_id,
       sum(runs_bat)::int                                 AS runs,
       count(*) FILTER (WHERE extra_type <> 'wide')::int  AS balls,     -- no-balls count as faced
       count(*) FILTER (WHERE runs_bat = 4)::int          AS fours,
       count(*) FILTER (WHERE runs_bat = 6)::int          AS sixes
  FROM balls
 WHERE match_id = $match AND game_no = $game AND seq <= $as_of
   AND ($innings::smallint IS NULL OR innings = $innings)
 GROUP BY striker_id
 ORDER BY runs DESC, balls ASC
 LIMIT $n;

-- get_top_bowlers(n)
SELECT bowler_id                                                                    AS player_id,
       count(*) FILTER (WHERE is_legal)::int                                        AS legal_balls,
       sum(runs_bat + CASE WHEN extra_type IN ('wide', 'no_ball') THEN extra_runs ELSE 0 END)::int
                                                                                    AS runs_conceded,
       count(*) FILTER (WHERE wicket_kind IN ('bowled', 'caught', 'lbw', 'stumped', 'hit_wicket'))::int
                                                                                    AS wickets
  FROM balls
 WHERE match_id = $match AND game_no = $game AND seq <= $as_of
 GROUP BY bowler_id
 ORDER BY wickets DESC, runs_conceded ASC
 LIMIT $n;

-- get_over(innings, over)
SELECT sum(total_runs)::int AS runs,
       count(*) FILTER (WHERE wicket_kind IS NOT NULL)::int AS wickets,
       count(*) FILTER (WHERE extra_type <> 'none')::int    AS extras_deliveries
  FROM balls
 WHERE match_id = $match AND game_no = $game AND innings = $innings AND over = $over AND seq <= $as_of;

-- get_fall_of_wickets(innings)
SELECT seq, over, legal_in_over, player_out_id, wicket_kind,
       (score ->> 'runs')::int    AS team_runs,
       (score ->> 'wickets')::int AS wicket_no
  FROM balls
 WHERE match_id = $match AND game_no = $game AND innings = $innings
   AND wicket_kind IS NOT NULL AND seq <= $as_of
 ORDER BY seq;
```

Cricket accounting rules encoded above: byes and leg byes are not charged to the bowler; run outs
are not bowler wickets; wides are not balls faced; no-balls are. A game is ~250 rows, so these
aggregates finish in well under a millisecond on `balls_over_idx`.

---

## 6. Concurrency and consistency summary

| Invariant | Enforced by | Tested by |
|---|---|---|
| `seq` unique, gap-free, strictly increasing | Row-locked counter on `matches` + `balls_pkey` | Realtime suite: contiguous seqs over a run with leader failover |
| One writer per match | `leader_epoch` fence in step 1 of §5.1 | Split-brain test: stale epoch → 0 rows → rollback |
| No prediction after an over starts | `FOR SHARE` on `match_state` + `last_ball_over` check (§5.3) | 50-way race across the lock instant |
| One prediction per fan per over | `predictions_one_per_over_key` | Duplicate → 409 |
| Each over scored exactly once | Scoring in the ball transaction, `status = 'open'` guard | Replay scoring over a seeded game twice; totals unchanged |
| Snapshot matches ledger | Same-transaction update | Nightly check: recompute `match_state` from `balls`, diff = 0 |
| Valid cricket rows | `CHECK` constraints in §4.4 | Constraint tests insert each invalid combination and expect `23514` |

Lock order everywhere: `matches` → `match_state` → `predictions` → `balls`. Admin `reset` and
`force` follow the same order because they go through the same writer.

---

## 7. Redis: projections and ephemeral state

Redis never holds the only copy of anything durable. Full key list in
[ARCHITECTURE.md §6.3](ARCHITECTURE.md); the data-management rules are:

| Data | Rebuild source | Consistency rule |
|---|---|---|
| Leaderboard ZSETs `lb:{match}:all`, `lb:{match}:game:{n}` | §5.4 query, `ZADD` in a `MULTI` | Applied per over through a Lua script with an `applied` marker (idempotent); full rebuild on leader start and whenever a key is missing |
| Rate-limit windows | None needed | Loss only resets windows; atomic Lua per check |
| Leader lock | Re-elected in ≤ 10 s | Correctness comes from the Postgres epoch, not the lock |
| LLM budgets, circuit breakers | None needed | Loss resets counters for the day |

Redis runs without persistence requirements (AOF optional). A `FLUSHALL` in production is a
non-event: the next leader tick rebuilds the leaderboard.

---

## 8. Roles, access and connections

### 8.1 Roles

```sql
CREATE ROLE krikbuzz_migrate LOGIN;     -- owns the schema; used only by the migration step
CREATE ROLE krikbuzz_app     LOGIN;     -- API, hub, simulator, workers
CREATE ROLE krikbuzz_ai_ro   LOGIN;     -- Ask tools, summary facts

GRANT USAGE ON SCHEMA public TO krikbuzz_app, krikbuzz_ai_ro;

GRANT SELECT                 ON teams, players                                   TO krikbuzz_app;
GRANT SELECT, INSERT, UPDATE ON users, matches, match_state, balls, predictions,
                                chat_messages, innings_summaries, push_subscriptions TO krikbuzz_app;
GRANT DELETE                 ON users, push_subscriptions, balls                 TO krikbuzz_app;  -- account deletion, dead endpoints, retention
GRANT EXECUTE ON FUNCTION bucket_for(integer), bucket_rank(text), bucket_points(text, text) TO krikbuzz_app, krikbuzz_ai_ro;

GRANT SELECT ON teams, players, matches, match_state, balls, innings_summaries TO krikbuzz_ai_ro;
-- No access to users, predictions, chat_messages or push_subscriptions.

ALTER ROLE krikbuzz_app   SET statement_timeout = '5s';
ALTER ROLE krikbuzz_app   SET lock_timeout = '2s';
ALTER ROLE krikbuzz_app   SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE krikbuzz_ai_ro SET statement_timeout = '2s';
ALTER ROLE krikbuzz_ai_ro SET default_transaction_read_only = on;
```

`lock_timeout = 2s` means a stuck lock surfaces as an error (and a watchdog restart) instead of a
silently stalled match.

### 8.2 Connection pools (per instance)

| Pool | Role | Size | Notes |
|---|---|---|---|
| `app` | `krikbuzz_app` | 10 | API + hub + workers |
| `ai` | `krikbuzz_ai_ro` | 3 | Ask and summary tools |
| `leader` | `krikbuzz_app` | 1 dedicated client | Session-level advisory lock fallback (ARCHITECTURE §3.3); must use a **direct** (non-PgBouncer) connection string, since transaction pooling drops session locks |

Two instances use at most ~28 connections, well inside small managed plans. If the host's pooled
endpoint is used for `app`, it must be in transaction mode and no code may rely on session state.

---

## 9. Data lifecycle

### 9.1 Migrations

- Drizzle schema in `apps/server/src/db/schema.ts`; `drizzle-kit generate` writes numbered SQL into `db/migrations/`; custom SQL migrations hold functions, triggers, roles and storage parameters.
- Forward-only. Never edit a merged migration. Destructive changes are split: expand (add column, dual-write) → backfill → contract (drop) in a later deploy.
- Index creation on `balls` after launch uses `CREATE INDEX CONCURRENTLY` in its own migration (outside a transaction).
- Applied once per deploy by the release command with `krikbuzz_migrate`, before new instances start. CI applies all migrations to an empty database and then runs `drizzle-kit check` to prove schema and migrations agree.

### 9.2 Seed

`pnpm seed` is idempotent (`ON CONFLICT DO NOTHING` / `DO UPDATE`):

1. Two fictional teams, 11 players each, 5 bowlers each.
2. The `demo` match and its initial `match_state` (innings 1, openers set, `rng_state` from a fixed seed).
3. The demo fan account (credentials only in the README, password from an env var at seed time).
4. Users listed in `ADMIN_EMAILS` promoted to `admin` (the only path to admin besides `pnpm seed:admin`).

A separate `pnpm seed:game` fixture writes one complete, deterministic game used by the AI eval and contract tests.

### 9.3 Retention

| Data | Kept | Mechanism |
|---|---|---|
| `balls` | All (default). Optional: games older than 72 h | Hourly leader job: `DELETE … WHERE match_id = $m AND game_no < $cutoff_game` in 5,000-row batches; BRIN-assisted |
| `predictions` | All (leaderboard history) | — |
| `chat_messages` visible / removed | 30 days | Daily batch delete |
| `chat_messages` blocked | 30 days (audit window) | Same job |
| `innings_summaries` | Follows `balls` | Same job |
| `push_subscriptions` | Until 404/410 from the push service | Deleted on send failure |
| `users` | Until the user deletes the account | Cascades to predictions and subscriptions; chat keeps `author_name` with `user_id = NULL` |

### 9.4 Backups and recovery

- Managed Postgres point-in-time recovery (7-day window minimum) plus a nightly `pg_dump --format=custom` to object storage, kept 14 days.
- Recovery objective: RPO ≤ 5 minutes (PITR), RTO ≤ 30 minutes.
- A restore drill runs once before submission: restore into a scratch database, run the consistency check (§6) and boot one instance against it.
- Losing data is survivable by design: even a total loss only resets the match to game 1; accounts are the one thing that needs the backup.

---

## 10. Capacity and performance

### 10.1 Growth

| | Per day | By 31 Jan 2027 (~41 days) |
|---|---|---|
| Balls (1 per 2.5 s) | 34,560 rows | ~1.42 M rows |
| `balls` heap (~260 B/row incl. `score`, commentary) | ~9 MB | ~370 MB |
| `balls` indexes (PK + over + partial + BRIN) | ~4 MB | ~160 MB |
| Everything else | Small | < 100 MB at realistic fan counts |
| **Total** | | **~0.6–0.7 GB** |

Pick a Postgres plan with at least 2 GB of storage (free tiers capped at 0.5 GB will fill around
mid-January), or enable 72 h ball retention, which caps the ledger at ~105k rows.

### 10.2 Query budgets

| Query | Budget (server time) | Basis |
|---|---|---|
| Ball transaction (§5.1) | p99 < 15 ms | 4–6 indexed single-row statements, same region |
| Replay page of 500 | < 20 ms | PK range scan |
| Prediction insert | p95 < 10 ms, plus up to one ball transaction of wait | Unique index + one shared row lock |
| Over scoring update | < 5 ms | Partial index of open rows |
| Leaderboard fallback | < 50 ms at 10k predictors | Covering partial index |
| Chat page | < 5 ms | Partial keyset index |
| Any AI tool | < 5 ms | ~250 rows per game |

CI runs `EXPLAIN (FORMAT JSON)` on each §5 query against the seeded game and fails if any of them
reports a sequential scan on `balls`, `predictions` or `chat_messages`.

### 10.3 Maintenance

- `matches` and `match_state` take ~35k updates/day each on one row. With `fillfactor = 50` the updates stay HOT; autovacuum per-table settings keep them tiny:
  ```sql
  ALTER TABLE match_state SET (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 5000);
  ALTER TABLE matches     SET (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 5000);
  ```
- `balls` is append-mostly; default autovacuum plus `autovacuum_vacuum_insert_scale_factor = 0.05` keeps the visibility map fresh for index-only scans.
- `pg_stat_statements` enabled; the top 10 statements by total time are reviewed before submission.

---

## 11. Scaling path

| Stage | Trigger | Change |
|---|---|---|
| Now (≤ 1k fans) | — | Single primary, schema above |
| 10k fans | Replay storms show in `pg_stat_statements` | Replay served from a Redis ring buffer of the last 500 balls; Postgres only for older gaps; CDN caches `/balls?since=` for 1 s |
| 50k fans | Prediction bursts (~7k inserts/s at over start) | Accept predictions into Redis (`HSETNX` per over + lock flag set by the ball writer), flush to Postgres in batches of 1,000 with `ON CONFLICT DO NOTHING`; the unique key stays the final guard |
| 100k fans | Read load on the primary | Read replica for replay, scorecards and AI tools (they already use a separate pool and tolerate ~100 ms lag via `asOfSeq`) |
| Many matches | `balls` in the tens of millions | Declarative partitioning of `balls` by `match_id` (list) or by `created_at` (range, monthly); retention becomes `DROP PARTITION` |
| Chat at scale | Chat writes dominate | Move chat to its own table space or store; it shares no transactions with balls |

The schema needs no redesign for any of these steps: keys, constraints and query shapes stay the same.

---

## 12. Testing the data layer

| Test | What it proves |
|---|---|
| Migrations from zero + `drizzle-kit check` | Migrations and `schema.ts` agree; the DDL here is real |
| Constraint suite | Every `CHECK` rejects its invalid case (wide with bat runs, wicket without player, bad bucket, 4 highlights…) with `23514` |
| Bucket parity | SQL `bucket_points` = TypeScript `pointsFor` for runs 0–36 × 3 buckets |
| Ball transaction | Seq contiguity, snapshot update, over scoring, mid-over void, game rollover, stale-epoch rollback |
| Over-lock race | 50 concurrent inserts across the first ball: accepted ⇔ committed before the ball |
| Duplicate prediction | Second insert → `23505` → 409 |
| Leaderboard parity | Redis projection after N overs = §5.4 query |
| Ledger consistency | `match_state` recomputed from `balls` with `applyBall` equals the stored row |
| Role isolation | `krikbuzz_ai_ro` gets `42501` on `SELECT * FROM users` and on any `INSERT` |
| Query plans | No seq scans on hot tables (§10.2) |

Each test file gets a fresh schema (`CREATE SCHEMA test_<uuid>` + migrations) so suites run in parallel against one Postgres container.
