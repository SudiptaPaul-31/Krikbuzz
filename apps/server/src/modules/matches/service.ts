// Match list, match detail with the live state (API §3.5, §4.3) and the player directory the
// ball endpoints use for names. Batting and bowling figures come from the shared scorecard, so no
// cricket rule lives here.
import {
  buildScorecard,
  oversDisplay,
  requiredRate,
  runRate,
  type Innings,
  type MatchStatus,
  type PlayerRef,
  type Score,
} from '@krikbuzz/shared';
import { toScoredBall } from '../balls/mapper.js';
import type { MatchesRepo, MatchRow, MatchStateRow } from './repo.js';

export interface TeamRef {
  id: string;
  name: string;
  shortName: string;
}

/** The parts of a match that never change: cached once per match. */
export interface Directory {
  id: string;
  title: string;
  teams: [TeamRef, TeamRef];
  oversPerInnings: number;
  team(id: string): TeamRef;
  player(id: string): PlayerRef;
}

export interface MatchSummary {
  id: string;
  title: string;
  teams: TeamRef[];
  status: MatchStatus;
  score: Score | null;
  lastSeq: number;
}

export interface BatterLine extends PlayerRef {
  runs: number;
  balls: number;
}

export interface BowlerLine extends PlayerRef {
  overs: string;
  runs: number;
  wickets: number;
}

export interface MatchState {
  game: number;
  innings: Innings;
  battingTeam: TeamRef;
  bowlingTeam: TeamRef;
  score: Score;
  requiredRate: number | null;
  striker: BatterLine;
  nonStriker: BatterLine;
  bowler: BowlerLine | null;
  lastSeq: number;
  simulator: 'running' | 'paused';
}

export interface MatchDetail {
  match: {
    id: string;
    title: string;
    teams: TeamRef[];
    status: MatchStatus;
    oversPerInnings: number;
    ballIntervalMs: number;
  };
  state: MatchState;
  predictableOvers: Array<{ innings: Innings; over: number }>;
}

export class DirectoryError extends Error {
  override name = 'DirectoryError';
}

function scoreOf(s: MatchStateRow): Score {
  return {
    runs: s.runs,
    wickets: s.wickets,
    overs: oversDisplay(s.legalBalls),
    runRate: runRate(s.runs, s.legalBalls),
    target: s.target,
  };
}

/**
 * Overs that would accept a prediction now (DATABASE §5.3): every later over of this innings,
 * then over 0 of the second innings while the first is on.
 */
export function predictableOvers(
  s: Pick<MatchStateRow, 'innings' | 'lastBallOver'>,
  oversPerInnings: number,
): Array<{ innings: Innings; over: number }> {
  const innings = s.innings as Innings;
  const out: Array<{ innings: Innings; over: number }> = [];
  for (let over = s.lastBallOver + 1; over < oversPerInnings; over++) out.push({ innings, over });
  if (innings === 1) out.push({ innings: 2, over: 0 });
  return out;
}

export function createMatchesService(deps: { repo: MatchesRepo; ballIntervalMs: number }) {
  const { repo } = deps;
  const directories = new Map<string, Promise<Directory | null>>();

  async function loadDirectory(matchId: string): Promise<Directory | null> {
    const current = await repo.current(matchId);
    if (!current) return null;
    const { match } = current;
    const squads = await repo.squads([match.teamAId, match.teamBId]);
    const teamMap = new Map<string, TeamRef>(
      squads.teams.map((t) => [t.id, { id: t.id, name: t.name, shortName: t.shortName }]),
    );
    const playerMap = new Map<string, PlayerRef>(
      squads.players.map((p) => [p.id, { id: p.id, name: p.name }]),
    );
    const team = (id: string) => {
      const t = teamMap.get(id);
      if (!t) throw new DirectoryError(`Team ${id} is not in match ${matchId}.`);
      return t;
    };
    return {
      id: match.id,
      title: match.title,
      teams: [team(match.teamAId), team(match.teamBId)],
      oversPerInnings: match.oversPerInnings,
      team,
      player(id) {
        const p = playerMap.get(id);
        if (!p) throw new DirectoryError(`Player ${id} is not in match ${matchId}.`);
        return p;
      },
    };
  }

  /** Static match data, cached; null (and not cached) for an unknown match. */
  function directory(matchId: string): Promise<Directory | null> {
    let entry = directories.get(matchId);
    if (!entry) {
      entry = loadDirectory(matchId).then((d) => {
        if (!d) directories.delete(matchId);
        return d;
      });
      entry.catch(() => directories.delete(matchId));
      directories.set(matchId, entry);
    }
    return entry;
  }

  async function state(dir: Directory, match: MatchRow, s: MatchStateRow): Promise<MatchState> {
    const rows = await repo.inningsBalls(dir.id, s.gameNo, s.innings);
    const card = buildScorecard(rows.map(toScoredBall));
    const batter = (id: string): BatterLine => {
      const e = card.batting.find((b) => b.playerId === id);
      return { ...dir.player(id), runs: e?.runs ?? 0, balls: e?.balls ?? 0 };
    };
    const bowler = (id: string): BowlerLine => {
      const e = card.bowling.find((b) => b.playerId === id);
      return {
        ...dir.player(id),
        overs: e?.overs ?? '0.0',
        runs: e?.runs ?? 0,
        wickets: e?.wickets ?? 0,
      };
    };
    return {
      game: s.gameNo,
      innings: s.innings as Innings,
      battingTeam: dir.team(s.battingTeamId),
      bowlingTeam: dir.team(s.bowlingTeamId),
      score: scoreOf(s),
      requiredRate: requiredRate({ ...s, oversPerInnings: match.oversPerInnings }),
      striker: batter(s.strikerId),
      nonStriker: batter(s.nonStrikerId),
      bowler: s.bowlerId ? bowler(s.bowlerId) : null,
      lastSeq: s.lastSeq,
      simulator: match.status === 'paused' ? 'paused' : 'running',
    };
  }

  return {
    directory,

    async list(): Promise<MatchSummary[]> {
      const out: MatchSummary[] = [];
      for (const id of await repo.matchIds()) {
        const [dir, current] = await Promise.all([directory(id), repo.current(id)]);
        if (!dir || !current) continue;
        const { match, state: s } = current;
        out.push({
          id,
          title: dir.title,
          teams: dir.teams,
          status: match.status as MatchStatus,
          // The current innings; null until its first ball (API §4.3).
          score: s.lastBallOver < 0 ? null : scoreOf(s),
          lastSeq: s.lastSeq,
        });
      }
      return out;
    },

    async detail(matchId: string): Promise<MatchDetail | null> {
      const [dir, current] = await Promise.all([directory(matchId), repo.current(matchId)]);
      if (!dir || !current) return null;
      const { match, state: s } = current;
      return {
        match: {
          id: dir.id,
          title: dir.title,
          teams: dir.teams,
          status: match.status as MatchStatus,
          oversPerInnings: dir.oversPerInnings,
          ballIntervalMs: deps.ballIntervalMs,
        },
        state: await state(dir, match, s),
        predictableOvers: predictableOvers(s, dir.oversPerInnings),
      };
    },
  };
}

export type MatchesService = ReturnType<typeof createMatchesService>;
