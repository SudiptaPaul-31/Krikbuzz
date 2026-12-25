// Drizzle schema mirroring DATABASE.md §4 exactly: names, types, CHECKs, keys and indexes.
// Not expressible here, so they live in hand-written migrations: the citext extension, the
// bucket_* and touch_updated_at functions, triggers, fillfactor and autovacuum settings, the
// covering predictions_scored_idx (INCLUDE), and grants (see db/migrations/*_custom_*.sql).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

/** Case-insensitive text (extension `citext`): A@x.com and a@x.com are one account. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// 4.2 Accounts
// ---------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    email: citext('email').notNull(),
    /** Null for accounts that only sign in with Google (AUTHENTICATION.md §18). */
    passwordHash: text('password_hash'),
    /** Google's stable account id (`sub`); null for password accounts. */
    googleSub: text('google_sub'),
    name: text('name').notNull(),
    role: text('role').notNull().default('fan'),
    tokenVersion: integer('token_version').notNull().default(0),
    /** Two-step sign-in (AUTHENTICATION.md §19): secrets are AES-GCM sealed, never plain. */
    totpSecret: text('totp_secret'),
    totpPendingSecret: text('totp_pending_secret'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    /** The 30 s step of the last accepted code: a code is never accepted twice. */
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    /** SHA-256 of each unused recovery code. */
    totpRecoveryHashes: text('totp_recovery_hashes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('users_token_version_check', sql`${t.tokenVersion} >= 0`),
    unique('users_email_key').on(t.email),
    check(
      'users_email_check',
      sql`${t.email} ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' AND char_length(${t.email}) <= 254`,
    ),
    check('users_name_check', sql`char_length(btrim(${t.name})) BETWEEN 1 AND 50`),
    check('users_role_check', sql`${t.role} IN ('fan', 'admin')`),
    check(
      'users_password_hash_check',
      sql`${t.passwordHash} IS NULL OR (${t.passwordHash} LIKE '$2%' AND char_length(${t.passwordHash}) = 60)`,
    ),
    unique('users_google_sub_key').on(t.googleSub),
    check(
      'users_credential_check',
      sql`${t.passwordHash} IS NOT NULL OR ${t.googleSub} IS NOT NULL`,
    ),
    check(
      'users_totp_check',
      sql`(${t.totpEnabledAt} IS NULL) = (${t.totpSecret} IS NULL) AND (${t.totpSecret} IS NULL OR ${t.passwordHash} IS NOT NULL)`,
    ),
  ],
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: createdAt(),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  },
  (t) => [
    unique('push_subscriptions_endpoint_key').on(t.endpoint),
    check(
      'push_subscriptions_endpoint_check',
      sql`${t.endpoint} ~ '^https://' AND char_length(${t.endpoint}) <= 1024`,
    ),
    index('push_subscriptions_user_idx').on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// 4.3 Reference data
// ---------------------------------------------------------------------------

export const teams = pgTable(
  'teams',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
  },
  (t) => [
    check('teams_id_check', sql`${t.id} ~ '^[A-Z]{2,4}$'`),
    check('teams_short_name_check', sql`char_length(${t.shortName}) BETWEEN 2 AND 4`),
  ],
);

export const players = pgTable(
  'players',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id),
    name: text('name').notNull(),
    role: text('role').notNull(),
    battingOrder: smallint('batting_order').notNull(),
    bowls: boolean('bowls').notNull().default(false),
  },
  (t) => [
    check('players_role_check', sql`${t.role} IN ('bat', 'bowl', 'all', 'wk')`),
    check('players_batting_order_check', sql`${t.battingOrder} BETWEEN 1 AND 11`),
    unique('players_team_order_key').on(t.teamId, t.battingOrder),
  ],
);

// ---------------------------------------------------------------------------
// 4.4 Match, live snapshot and the ball ledger
// ---------------------------------------------------------------------------

export const matches = pgTable(
  'matches',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    teamAId: text('team_a_id')
      .notNull()
      .references(() => teams.id),
    teamBId: text('team_b_id')
      .notNull()
      .references(() => teams.id),
    oversPerInnings: smallint('overs_per_innings').notNull().default(20),
    status: text('status').notNull().default('live'),
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    gameNo: integer('game_no').notNull().default(1),
    leaderEpoch: bigint('leader_epoch', { mode: 'number' }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('matches_id_check', sql`${t.id} ~ '^[a-z0-9-]{1,32}$'`),
    check('matches_teams_check', sql`${t.teamAId} <> ${t.teamBId}`),
    check('matches_overs_check', sql`${t.oversPerInnings} BETWEEN 1 AND 50`),
    check('matches_status_check', sql`${t.status} IN ('scheduled', 'live', 'paused', 'completed')`),
    check('matches_last_seq_check', sql`${t.lastSeq} >= 0`),
    check('matches_game_no_check', sql`${t.gameNo} >= 1`),
  ],
);

export const matchState = pgTable(
  'match_state',
  {
    matchId: text('match_id')
      .primaryKey()
      .references(() => matches.id),
    gameNo: integer('game_no').notNull(),
    innings: smallint('innings').notNull(),
    battingTeamId: text('batting_team_id')
      .notNull()
      .references(() => teams.id),
    bowlingTeamId: text('bowling_team_id')
      .notNull()
      .references(() => teams.id),
    runs: integer('runs').notNull().default(0),
    wickets: smallint('wickets').notNull().default(0),
    legalBalls: smallint('legal_balls').notNull().default(0),
    /** Over of the latest delivery this innings; -1 = none yet. The over lock reads this. */
    lastBallOver: smallint('last_ball_over').notNull().default(-1),
    target: integer('target'),
    strikerId: text('striker_id')
      .notNull()
      .references(() => players.id),
    nonStrikerId: text('non_striker_id')
      .notNull()
      .references(() => players.id),
    bowlerId: text('bowler_id').references(() => players.id),
    lastOverBowlerId: text('last_over_bowler_id').references(() => players.id),
    nextBatterOrder: smallint('next_batter_order').notNull().default(3),
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    rngState: bigint('rng_state', { mode: 'number' }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('match_state_innings_check', sql`${t.innings} IN (1, 2)`),
    check(
      'match_state_runs_check',
      sql`${t.runs} >= 0 AND ${t.wickets} BETWEEN 0 AND 10 AND ${t.legalBalls} >= 0`,
    ),
    check('match_state_over_check', sql`${t.lastBallOver} >= -1`),
    check('match_state_target_check', sql`(${t.innings} = 1) = (${t.target} IS NULL)`),
    check('match_state_teams_check', sql`${t.battingTeamId} <> ${t.bowlingTeamId}`),
    check('match_state_batters_check', sql`${t.strikerId} <> ${t.nonStrikerId}`),
  ],
);

export const balls = pgTable(
  'balls',
  {
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    gameNo: integer('game_no').notNull(),
    innings: smallint('innings').notNull(),
    /** 0-based. */
    over: smallint('over').notNull(),
    /** Legal balls in this over including this one (0–6). */
    legalInOver: smallint('legal_in_over').notNull(),
    /** Every delivery in this over including extras (1-based). */
    deliveryInOver: smallint('delivery_in_over').notNull(),
    battingTeamId: text('batting_team_id')
      .notNull()
      .references(() => teams.id),
    strikerId: text('striker_id')
      .notNull()
      .references(() => players.id),
    nonStrikerId: text('non_striker_id')
      .notNull()
      .references(() => players.id),
    bowlerId: text('bowler_id')
      .notNull()
      .references(() => players.id),
    runsBat: smallint('runs_bat').notNull().default(0),
    extraType: text('extra_type').notNull().default('none'),
    extraRuns: smallint('extra_runs').notNull().default(0),
    isLegal: boolean('is_legal').notNull(),
    totalRuns: smallint('total_runs').generatedAlwaysAs(sql`runs_bat + extra_runs`),
    wicketKind: text('wicket_kind'),
    playerOutId: text('player_out_id').references(() => players.id),
    fielderId: text('fielder_id').references(() => players.id),
    /** Scoreboard after this ball, exactly the wire `score`. */
    score: jsonb('score').notNull(),
    commentary: text('commentary'),
    commentarySource: text('commentary_source'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'balls_pkey', columns: [t.matchId, t.seq] }),
    check('balls_seq_check', sql`${t.seq} > 0`),
    check('balls_innings_check', sql`${t.innings} IN (1, 2)`),
    check(
      'balls_position_check',
      sql`${t.over} >= 0 AND ${t.legalInOver} BETWEEN 0 AND 6 AND ${t.deliveryInOver} >= 1`,
    ),
    check('balls_runs_check', sql`${t.runsBat} BETWEEN 0 AND 7 AND ${t.extraRuns} BETWEEN 0 AND 7`),
    check(
      'balls_extra_type_check',
      sql`${t.extraType} IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')`,
    ),
    check('balls_legal_check', sql`${t.isLegal} = (${t.extraType} NOT IN ('wide', 'no_ball'))`),
    check(
      'balls_extra_runs_check',
      sql`(${t.extraType} = 'none' AND ${t.extraRuns} = 0)
        OR (${t.extraType} IN ('wide', 'no_ball') AND ${t.extraRuns} >= 1)
        OR (${t.extraType} IN ('bye', 'leg_bye') AND ${t.extraRuns} >= 1 AND ${t.runsBat} = 0)`,
    ),
    check('balls_wide_bat_check', sql`${t.extraType} <> 'wide' OR ${t.runsBat} = 0`),
    check(
      'balls_wicket_kind_check',
      sql`${t.wicketKind} IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')`,
    ),
    check('balls_wicket_check', sql`(${t.wicketKind} IS NULL) = (${t.playerOutId} IS NULL)`),
    check(
      'balls_wicket_wide_check',
      sql`${t.extraType} <> 'wide' OR ${t.wicketKind} IS NULL OR ${t.wicketKind} IN ('run_out', 'stumped', 'hit_wicket')`,
    ),
    check(
      'balls_score_check',
      sql`jsonb_typeof(${t.score}) = 'object' AND ${t.score} ?& ARRAY['runs', 'wickets', 'overs', 'runRate']`,
    ),
    check(
      'balls_commentary_check',
      sql`(${t.commentary} IS NULL) = (${t.commentarySource} IS NULL)
        AND (${t.commentary} IS NULL OR char_length(${t.commentary}) <= 280)
        AND (${t.commentarySource} IS NULL OR ${t.commentarySource} IN ('llm', 'template'))`,
    ),
    index('balls_over_idx').on(t.matchId, t.gameNo, t.innings, t.over),
    index('balls_wickets_idx')
      .on(t.matchId, t.gameNo, t.innings, t.seq)
      .where(sql`${t.wicketKind} IS NOT NULL`),
    index('balls_created_brin').using('brin', t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// 4.5 Predictions
// ---------------------------------------------------------------------------

export const predictions = pgTable(
  'predictions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id),
    gameNo: integer('game_no').notNull(),
    innings: smallint('innings').notNull(),
    over: smallint('over').notNull(),
    bucket: text('bucket').notNull(),
    status: text('status').notNull().default('open'),
    points: smallint('points'),
    actualRuns: smallint('actual_runs'),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    unique('predictions_one_per_over_key').on(t.userId, t.matchId, t.gameNo, t.innings, t.over),
    check('predictions_innings_check', sql`${t.innings} IN (1, 2) AND ${t.over} >= 0`),
    check('predictions_bucket_check', sql`${t.bucket} IN ('0-5', '6-10', '11+')`),
    check('predictions_status_check', sql`${t.status} IN ('open', 'scored', 'void')`),
    check(
      'predictions_points_check',
      sql`(${t.status} = 'scored') = (${t.points} IS NOT NULL) AND (${t.points} IS NULL OR ${t.points} IN (0, 3, 10))`,
    ),
    check('predictions_resolved_check', sql`(${t.status} = 'open') = (${t.resolvedAt} IS NULL)`),
    index('predictions_open_over_idx')
      .on(t.matchId, t.gameNo, t.innings, t.over)
      .where(sql`${t.status} = 'open'`),
    // predictions_scored_idx needs INCLUDE (…), which Drizzle cannot express: see the custom migration.
  ],
);

/** The fan forecast (DATABASE §4.5b): one pick per fan per game, changeable in innings 1. */
export const forecasts = pgTable(
  'forecasts',
  {
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id),
    gameNo: integer('game_no').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'forecasts_pkey', columns: [t.matchId, t.gameNo, t.userId] }),
    check('forecasts_game_check', sql`${t.gameNo} >= 1`),
    index('forecasts_tally_idx').on(t.matchId, t.gameNo, t.teamId),
  ],
);

// ---------------------------------------------------------------------------
// 4.6 Chat
// ---------------------------------------------------------------------------

export const chatMessages = pgTable(
  'chat_messages',
  {
    /** UUID v7: time-ordered, used as the page cursor. */
    id: uuid('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Snapshot at send time, so history survives account deletion. */
    authorName: text('author_name').notNull(),
    text: text('text').notNull(),
    status: text('status').notNull().default('visible'),
    moderationCategory: text('moderation_category'),
    moderationSource: text('moderation_source').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('chat_messages_text_check', sql`char_length(${t.text}) BETWEEN 1 AND 280`),
    check('chat_messages_status_check', sql`${t.status} IN ('visible', 'blocked', 'removed')`),
    check(
      'chat_messages_category_check',
      sql`${t.moderationCategory} IS NULL
        OR ${t.moderationCategory} IN ('ok', 'abuse', 'hate', 'sexual', 'threat', 'spam', 'pii', 'link')`,
    ),
    check(
      'chat_messages_source_check',
      sql`${t.moderationSource} IN ('local', 'llm', 'llm_async')`,
    ),
    index('chat_messages_feed_idx')
      .on(t.matchId, t.id.desc())
      .where(sql`${t.status} = 'visible'`),
    index('chat_messages_user_idx').on(t.userId, t.createdAt.desc()),
  ],
);

// ---------------------------------------------------------------------------
// 4.7 AI output
// ---------------------------------------------------------------------------

export const inningsSummaries = pgTable(
  'innings_summaries',
  {
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id),
    gameNo: integer('game_no').notNull(),
    innings: smallint('innings').notNull(),
    summary: text('summary').notNull(),
    highlights: jsonb('highlights').notNull(),
    source: text('source').notNull(),
    asOfSeq: bigint('as_of_seq', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'innings_summaries_pkey', columns: [t.matchId, t.gameNo, t.innings] }),
    check('innings_summaries_innings_check', sql`${t.innings} IN (1, 2)`),
    check('innings_summaries_summary_check', sql`char_length(${t.summary}) BETWEEN 1 AND 1200`),
    check(
      'innings_summaries_highlights_check',
      sql`jsonb_typeof(${t.highlights}) = 'array' AND jsonb_array_length(${t.highlights}) = 3`,
    ),
    check('innings_summaries_source_check', sql`${t.source} IN ('llm', 'template')`),
  ],
);
