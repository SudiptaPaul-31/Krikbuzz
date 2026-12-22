// Test data for the web unit tests (not imported by the app).
import type { BallMessage, MatchState } from '@krikbuzz/shared';

const P = (id: string, name: string) => ({ id, name });

export function ball(seq: number, over = 0, extra: Partial<BallMessage> = {}): BallMessage {
  const n = ((seq - 1) % 6) + 1;
  return {
    type: 'ball',
    seq,
    matchId: 'demo',
    game: 1,
    innings: 1,
    over,
    ball: n,
    display: `${over}.${n}`,
    batter: P('p1', 'Arjun Rao'),
    bowler: P('q3', 'Kabir Sen'),
    runsBat: 1,
    extras: { type: 'none', runs: 0 },
    isLegal: true,
    wicket: null,
    score: { runs: seq, wickets: 0, overs: `${over}.${n}`, runRate: 6, target: null },
    commentary: null,
    ts: 1_000 + seq,
    ...extra,
  };
}

export function matchState(lastSeq: number): MatchState {
  return {
    game: 1,
    innings: 1,
    battingTeam: { id: 'MUM', name: 'Mumbai Monsoons', shortName: 'MUM' },
    bowlingTeam: { id: 'KOL', name: 'Kolkata Comets', shortName: 'KOL' },
    score: { runs: lastSeq, wickets: 0, overs: '0.0', runRate: 0, target: null },
    requiredRate: null,
    striker: { ...P('p1', 'Arjun Rao'), runs: 0, balls: 0 },
    nonStriker: { ...P('p2', 'Dev Iyer'), runs: 0, balls: 0 },
    bowler: null,
    lastSeq,
    simulator: 'running',
  };
}
