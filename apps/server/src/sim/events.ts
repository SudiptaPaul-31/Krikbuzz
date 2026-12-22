// Turns a committed ball (or an admin reset) into the messages fans receive (API.md §5.3), in the
// order they must arrive: the ball, then the prediction window it moves, then over, innings and
// game changes, then the settled predictions. Pure: the caller publishes the result after the
// transaction has committed.
import {
  bucketOf,
  type Bucket,
  type Innings,
  type MatchState,
  type StateMessage,
} from '@krikbuzz/shared';
import { toWireBall, type PlayerLookup } from '../modules/balls/mapper.js';
import type {
  BusMessage,
  MatchMessage,
  PredictionResultsMessage,
  TeamRef,
} from '../realtime/messages.js';
import type {
  ResetGameResult,
  ScoredPrediction,
  VoidedPrediction,
  WriteBallResult,
} from './ball-writer.js';
import type { Roster } from './roster.js';

function teamRef(roster: Roster, id: string): TeamRef {
  const team = roster.team(id);
  return { id: team.id, name: team.name, shortName: team.shortName };
}

/** Just `{id, name}` (API §3.2): the roster's player carries more than the wire may show. */
export function playerRefs(roster: Roster): PlayerLookup {
  return (id) => {
    const p = roster.player(id);
    return { id: p.id, name: p.name };
  };
}

export function ballMessages(
  matchId: string,
  roster: Roster,
  result: WriteBallResult,
  /** Publish time, stamped on the ball as `ts` (API §3.4). */
  now: number,
): BusMessage[] {
  const { ball: row, events, next } = result;
  const atSeq = row.seq;
  const game = row.gameNo;
  const innings = row.innings as Innings;
  const out: BusMessage[] = [{ ...toWireBall(row, playerRefs(roster)), ts: now }];

  // The first delivery of over N locks predictions on N and opens N+1 (API §5.3), unless N is
  // the innings' last over. The snapshot after the ball still has this innings unless it ended.
  if (row.deliveryInOver === 1) {
    out.push({
      type: 'prediction_window',
      matchId,
      game,
      innings,
      over: row.over,
      status: 'locked',
      atSeq,
    });
    if (row.over + 1 < next.oversPerInnings) {
      out.push({
        type: 'prediction_window',
        matchId,
        game,
        innings,
        over: row.over + 1,
        status: 'open',
        atSeq,
      });
    }
  }

  for (const event of events) {
    switch (event.type) {
      case 'over_end':
        out.push({
          type: 'over_end',
          matchId,
          game,
          innings,
          over: event.over,
          runs: event.runs,
          wickets: event.wickets,
          bucket: bucketOf(event.runs),
          score: event.score,
          atSeq,
        });
        break;
      case 'innings_end':
        out.push({
          type: 'innings_end',
          matchId,
          game,
          innings: event.innings,
          score: event.score,
          target: event.target,
          atSeq,
        });
        break;
      case 'game_end':
        out.push(gameStart(matchId, roster, next.game, next.battingTeam, next.bowlingTeam, atSeq));
        break;
    }
  }
  const settled = results(
    matchId,
    { game, innings, over: row.over },
    result.scored,
    result.voided,
    atSeq,
  );
  if (settled) out.push(settled);
  return out;
}

/** The per-user results bundle, or null when nobody's prediction settled on this ball. */
function results(
  matchId: string,
  scoredOver: { game: number; innings: Innings; over: number },
  scored: ScoredPrediction[],
  voided: VoidedPrediction[],
  atSeq: number,
): PredictionResultsMessage | null {
  if (scored.length === 0 && voided.length === 0) return null;
  return {
    type: 'prediction_results',
    matchId,
    results: [
      ...scored.map((s) => ({
        userId: s.userId,
        ...scoredOver,
        bucket: s.bucket,
        status: 'scored' as const,
        points: s.points as 0 | 3 | 10,
        actualRuns: s.actualRuns,
        actualBucket: bucketOf(s.actualRuns) as Bucket | null,
      })),
      ...voided.map((v) => ({
        userId: v.userId,
        game: v.game,
        innings: v.innings,
        over: v.over,
        bucket: v.bucket,
        status: 'void' as const,
        points: null,
        actualRuns: null,
        actualBucket: null,
      })),
    ],
    atSeq,
  };
}

export function resetMessages(
  matchId: string,
  roster: Roster,
  result: ResetGameResult,
): BusMessage[] {
  const out: BusMessage[] = [
    gameStart(matchId, roster, result.game, result.battingTeam, result.bowlingTeam, result.atSeq),
  ];
  const settled = results(
    matchId,
    { game: 0, innings: 1, over: 0 },
    [],
    result.voided,
    result.atSeq,
  );
  if (settled) out.push(settled);
  return out;
}

function gameStart(
  matchId: string,
  roster: Roster,
  game: number,
  batting: string,
  bowling: string,
  atSeq: number,
): MatchMessage {
  return {
    type: 'game_start',
    matchId,
    game,
    battingTeam: teamRef(roster, batting),
    bowlingTeam: teamRef(roster, bowling),
    atSeq,
  };
}

/** The live state after a ball, for the scoreboard header (API §5.3 `state`). */
export function stateMessage(matchId: string, state: MatchState): StateMessage {
  return { type: 'state', matchId, state, atSeq: state.lastSeq };
}
