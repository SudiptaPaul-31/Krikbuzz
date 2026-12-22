// `pnpm seed` (DATABASE.md §9.2). Idempotent: running it twice changes nothing the second time,
// and it never resets a match that is already being played.
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { and, inArray, ne, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { uuidv7 } from 'uuidv7';
import { loadDbScriptConfig, type DbScriptConfig } from '../config/env.js';
import { describeError } from './errors.js';
import { matches, matchState, players, teams, users } from './schema.js';
import * as schema from './schema.js';
import { assertRoster, DEMO_MATCH, TEAMS } from './seed-data.js';

/** bcrypt cost (ARCHITECTURE.md §13.1). */
export const BCRYPT_COST = 12;

export interface SeedReport {
  demoFan: 'created' | 'exists' | 'skipped';
  promotedAdmins: number;
}

type SeedDb = NodePgDatabase<typeof schema>;

export async function seed(db: SeedDb, config: DbScriptConfig): Promise<SeedReport> {
  for (const team of TEAMS) assertRoster(team);

  const demoFanHash =
    config.DEMO_FAN_EMAIL && config.DEMO_FAN_PASSWORD
      ? await bcrypt.hash(config.DEMO_FAN_PASSWORD, BCRYPT_COST)
      : undefined;

  return db.transaction(async (tx) => {
    // 1. Teams and players: reference data, kept in step with seed-data.ts.
    for (const team of TEAMS) {
      await tx
        .insert(teams)
        .values({ id: team.id, name: team.name, shortName: team.shortName })
        .onConflictDoUpdate({
          target: teams.id,
          set: { name: team.name, shortName: team.shortName },
        });
      for (const [index, player] of team.players.entries()) {
        const row = {
          id: player.id,
          teamId: team.id,
          name: player.name,
          role: player.role,
          battingOrder: index + 1,
          bowls: player.bowls,
        };
        await tx
          .insert(players)
          .values(row)
          .onConflictDoUpdate({
            target: players.id,
            set: { name: row.name, role: row.role, bowls: row.bowls },
          });
      }
    }

    // 2. The demo match and its starting snapshot. DO NOTHING: never reset a live match.
    await tx
      .insert(matches)
      .values({
        id: DEMO_MATCH.id,
        title: DEMO_MATCH.title,
        teamAId: DEMO_MATCH.teamAId,
        teamBId: DEMO_MATCH.teamBId,
        oversPerInnings: config.OVERS_PER_INNINGS,
        status: 'live',
      })
      .onConflictDoNothing({ target: matches.id });

    const [striker, nonStriker] = DEMO_MATCH.firstBatting.players;
    if (!striker || !nonStriker) throw new Error('Batting team needs two openers.');
    await tx
      .insert(matchState)
      .values({
        matchId: DEMO_MATCH.id,
        gameNo: 1,
        innings: 1,
        battingTeamId: DEMO_MATCH.firstBatting.id,
        bowlingTeamId: DEMO_MATCH.firstBowling.id,
        strikerId: striker.id,
        nonStrikerId: nonStriker.id,
        nextBatterOrder: 3,
        rngState: DEMO_MATCH.rngSeed,
      })
      .onConflictDoNothing({ target: matchState.matchId });

    // 3. Demo fan. DO NOTHING: an existing account keeps its password and history.
    let demoFan: SeedReport['demoFan'] = 'skipped';
    if (config.DEMO_FAN_EMAIL && demoFanHash) {
      const inserted = await tx
        .insert(users)
        .values({
          id: uuidv7(),
          email: config.DEMO_FAN_EMAIL.toLowerCase(),
          passwordHash: demoFanHash,
          name: 'Demo Fan',
        })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      demoFan = inserted.length > 0 ? 'created' : 'exists';
    }

    // 4. ADMIN_EMAILS → admin. One of only two paths to admin (AUTHENTICATION.md).
    let promotedAdmins = 0;
    if (config.ADMIN_EMAILS.length > 0) {
      const promoted = await tx
        .update(users)
        .set({ role: 'admin', tokenVersion: sql`${users.tokenVersion} + 1` })
        .where(and(ne(users.role, 'admin'), inArray(users.email, config.ADMIN_EMAILS)))
        .returning({ id: users.id });
      promotedAdmins = promoted.length;
    }

    // The roster rules the simulator relies on, checked against what is now stored.
    const counts = await tx.execute<{ team_id: string; players: number; bowlers: number }>(
      sql`SELECT team_id, count(*)::int AS players, count(*) FILTER (WHERE bowls)::int AS bowlers
          FROM players GROUP BY team_id`,
    );
    for (const row of counts.rows) {
      if (row.players !== 11 || row.bowlers !== 5) {
        throw new Error(`${row.team_id}: ${row.players} players / ${row.bowlers} bowlers stored`);
      }
    }

    return { demoFan, promotedAdmins };
  });
}

async function main(): Promise<void> {
  const config = loadDbScriptConfig(process.env);
  const pool = new pg.Pool({
    connectionString: config.DATABASE_MIGRATE_URL,
    max: 1,
    application_name: 'krikbuzz-seed',
  });
  try {
    const report = await seed(drizzle(pool, { schema }), config);
    const fan =
      report.demoFan === 'skipped'
        ? 'demo fan skipped (set DEMO_FAN_EMAIL and DEMO_FAN_PASSWORD)'
        : `demo fan ${report.demoFan}`;
    process.stdout.write(
      `Seed done: 2 teams, 22 players, match "${DEMO_MATCH.id}", ${fan}, ${report.promotedAdmins} admin(s) promoted.\n`,
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    process.stderr.write(`Seed failed: ${describeError(err)}\n`);
    process.exit(1);
  });
}
