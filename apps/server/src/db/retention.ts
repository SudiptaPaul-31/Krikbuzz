// Retention (DATABASE.md §9.3), off unless RETENTION_ENABLED. Hourly, on the leader only:
// - chat messages (visible, removed or blocked) older than RETENTION_CHAT_DAYS;
// - balls, and their innings summaries, of games older than RETENTION_BALL_HOURS: every game
//   before the newest game that has a ball older than the cutoff (seq and time only go forward,
//   so each of those games ended before that ball). The current game is never touched.
// Deletes run in batches so no statement holds locks for long; /balls then answers with
// `truncatedBefore` for a `since` below the oldest ball kept (API §4.3). Predictions and the
// leaderboard are kept.
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Logger } from 'pino';

export interface RetentionOptions {
  db: NodePgDatabase<Record<string, unknown>>;
  matchId: string;
  logger: Logger;
  /** Only the leader prunes, so two instances never race on the same rows. */
  isLeader: () => boolean;
  ballHours: number;
  chatDays: number;
  batch?: number;
  intervalMs?: number;
}

export interface RetentionRun {
  chat: number;
  balls: number;
  summaries: number;
  /** The newest game whose balls were removed, or null. */
  throughGame: number | null;
}

export function createRetention(o: RetentionOptions) {
  const batch = o.batch ?? 5_000;
  let timer: NodeJS.Timeout | undefined;
  let running = false;

  async function deleteInBatches(statement: () => ReturnType<typeof sql>): Promise<number> {
    let total = 0;
    for (;;) {
      const res = await o.db.execute(statement());
      const n = res.rowCount ?? 0;
      total += n;
      if (n < batch) return total;
    }
  }

  async function runOnce(): Promise<RetentionRun | null> {
    if (running || !o.isLeader()) return null;
    running = true;
    try {
      const chat = await deleteInBatches(
        () => sql`
          DELETE FROM chat_messages WHERE id IN (
            SELECT id FROM chat_messages
             WHERE match_id = ${o.matchId}
               AND created_at < now() - make_interval(days => ${o.chatDays})
             LIMIT ${batch})`,
      );

      const head = await o.db.execute<{ cutoff: number | null; current: number }>(sql`
        SELECT (SELECT max(game_no) FROM balls
                 WHERE match_id = ${o.matchId}
                   AND created_at < now() - make_interval(hours => ${o.ballHours}))::int AS cutoff,
               (SELECT game_no FROM matches WHERE id = ${o.matchId})::int AS current`);
      const row = head.rows[0];
      // Games strictly before the cutoff game, and never the one being played.
      const before = row?.cutoff == null ? null : Math.min(row.cutoff, row.current);
      let balls = 0;
      let summaries = 0;
      if (before !== null && before > 1) {
        balls = await deleteInBatches(
          () => sql`
            DELETE FROM balls WHERE (match_id, seq) IN (
              SELECT match_id, seq FROM balls
               WHERE match_id = ${o.matchId} AND game_no < ${before}
               ORDER BY seq LIMIT ${batch})`,
        );
        const s = await o.db.execute(
          sql`DELETE FROM innings_summaries WHERE match_id = ${o.matchId} AND game_no < ${before}`,
        );
        summaries = s.rowCount ?? 0;
        // Votes of the pruned games go with them (DATABASE §9.3).
        await o.db.execute(
          sql`DELETE FROM forecasts WHERE match_id = ${o.matchId} AND game_no < ${before}`,
        );
      }
      const run = { chat, balls, summaries, throughGame: balls > 0 ? before! - 1 : null };
      if (chat || balls || summaries) o.logger.info(run, 'retention pruned old rows');
      return run;
    } catch (err) {
      o.logger.warn({ err }, 'retention run failed; will retry next hour');
      return null;
    } finally {
      running = false;
    }
  }

  return {
    runOnce,
    start() {
      timer = setInterval(() => void runOnce(), o.intervalMs ?? 3_600_000);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
    },
  };
}
