// The messages a committed ball becomes (API.md §5.3), driven by the real scoring engine over a
// short 2-over game, with the writer's innings and game transitions mirrored here.
import { applyBall, type Delivery, type InningsState } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { KOLKATA, MUMBAI } from '../../src/db/seed-data.js';
import type { BallRow } from '../../src/modules/balls/mapper.js';
import { isBusMessage, type BusMessage } from '../../src/realtime/messages.js';
import type { ResetGameResult, WriteBallResult } from '../../src/sim/ball-writer.js';
import { ballMessages, resetMessages, stateMessage } from '../../src/sim/events.js';
import { createRoster } from '../../src/sim/roster.js';

const roster = createRoster([KOLKATA, MUMBAI]);
const OVERS = 2;

const six: Delivery = { runsBat: 6, extra: { type: 'none', runs: 0 }, wicket: null };
const dot: Delivery = { runsBat: 0, extra: { type: 'none', runs: 0 }, wicket: null };
const wide: Delivery = { runsBat: 0, extra: { type: 'wide', runs: 1 }, wicket: null };

/** Bowls deliveries like the writer: one result per ball, moving to the next innings or game. */
function bowl(deliveries: Delivery[]) {
  let state: InningsState = roster.startInnings({
    game: 1,
    innings: 1,
    battingTeam: 'MUM',
    oversPerInnings: OVERS,
  });
  let seq = 0;
  return deliveries.map((delivery) => {
    const { state: after, ball, events } = applyBall(state, delivery, roster.bowlerFor(state));
    const row = {
      matchId: 'demo',
      seq: ++seq,
      gameNo: ball.game,
      innings: ball.innings,
      over: ball.over,
      legalInOver: ball.legalInOver,
      deliveryInOver: ball.deliveryInOver,
      battingTeamId: ball.battingTeam,
      strikerId: ball.strikerId,
      nonStrikerId: ball.nonStrikerId,
      bowlerId: ball.bowlerId,
      runsBat: ball.runsBat,
      extraType: ball.extras.type,
      extraRuns: ball.extras.runs,
      isLegal: ball.isLegal,
      wicketKind: ball.wicket?.kind ?? null,
      playerOutId: ball.wicket?.playerOutId ?? null,
      fielderId: ball.wicket?.fielderId ?? null,
      score: ball.score,
      commentary: null,
    } as unknown as BallRow;
    const end = events.find((e) => e.type === 'innings_end');
    let next = after;
    if (end?.target != null) {
      next = roster.startInnings({
        game: state.game,
        innings: 2,
        battingTeam: state.bowlingTeam,
        oversPerInnings: OVERS,
        target: end.target,
      });
    } else if (end) {
      next = roster.startInnings({
        game: state.game + 1,
        innings: 1,
        battingTeam: state.battingTeam,
        oversPerInnings: OVERS,
      });
    }
    state = next;
    const result: WriteBallResult = { ball: row, events, scored: [], voided: [], next };
    return ballMessages('demo', roster, result, 1_766_314_321_123);
  });
}

const kinds = (msgs: BusMessage[]) =>
  msgs.map((m) => (m.type === 'prediction_window' ? `window:${m.over}:${m.status}` : m.type));

describe('ballMessages', () => {
  it('sends the ball first, with player refs that are only id and name', () => {
    const [first] = bowl([dot]);
    const ball = first![0]!;
    expect(ball).toMatchObject({
      type: 'ball',
      seq: 1,
      display: '0.1',
      game: 1,
      innings: 1,
      ts: 1_766_314_321_123,
    });
    if (ball.type !== 'ball') throw new Error('expected a ball');
    expect(Object.keys(ball.batter).sort()).toEqual(['id', 'name']);
    expect(Object.keys(ball.bowler).sort()).toEqual(['id', 'name']);
  });

  it('the first delivery of an over locks it and opens the next', () => {
    const out = bowl([dot, dot]);
    expect(kinds(out[0]!)).toEqual(['ball', 'window:0:locked', 'window:1:open']);
    expect(kinds(out[1]!)).toEqual(['ball']);
    expect(out[0]![1]).toMatchObject({ matchId: 'demo', game: 1, innings: 1, atSeq: 1 });
  });

  it('a wide first counts as the first delivery; the legal ball after it opens nothing', () => {
    const out = bowl([wide, dot]);
    expect(kinds(out[0]!)).toEqual(['ball', 'window:0:locked', 'window:1:open']);
    expect(kinds(out[1]!)).toEqual(['ball']);
  });

  it('ends the over with its runs and bucket, and opens no over past the last', () => {
    // Six legal balls and a wide: the over ends on the 7th delivery.
    const out = bowl([six, six, dot, dot, wide, dot, dot]);
    const overEnd = out[6]!;
    expect(kinds(overEnd)).toEqual(['ball', 'over_end']);
    expect(overEnd[1]).toMatchObject({
      type: 'over_end',
      over: 0,
      runs: 13,
      wickets: 0,
      bucket: '11+',
      atSeq: 7,
      score: { runs: 13, overs: '1.0' },
    });
    // Over 1 is the last of a 2-over innings: it locks, nothing opens.
    expect(kinds(bowl([...Array(6).fill(dot), dot])[6]!)).toEqual(['ball', 'window:1:locked']);
  });

  it('the last ball of a game: ball, over_end, innings_end, then game_start, all at its seq', () => {
    // Innings 1: 12 dots (0/0). Innings 2: a six on the first ball wins it.
    const out = bowl([...Array(12).fill(dot), six]);
    expect(kinds(out[11]!)).toEqual(['ball', 'over_end', 'innings_end']);
    expect(out[11]![2]).toMatchObject({ type: 'innings_end', innings: 1, target: 1, atSeq: 12 });

    const last = out[12]!;
    expect(kinds(last)).toEqual([
      'ball',
      'window:0:locked',
      'window:1:open',
      'innings_end',
      'game_start',
    ]);
    expect(last[3]).toMatchObject({ innings: 2, target: null, score: { runs: 6 } });
    expect(last[4]).toEqual({
      type: 'game_start',
      matchId: 'demo',
      game: 2,
      battingTeam: { id: 'KOL', name: 'Kolkata Comets', shortName: 'KOL' },
      bowlingTeam: { id: 'MUM', name: MUMBAI.name, shortName: MUMBAI.shortName },
      atSeq: 13,
    });
    expect(last.every((m) => m.type === 'ball' || ('atSeq' in m && m.atSeq === 13))).toBe(true);
  });
});

describe('resetMessages', () => {
  it('announces the new game after the last ball bowled', () => {
    const result = {
      game: 5,
      battingTeam: 'MUM',
      bowlingTeam: 'KOL',
      voided: [],
      atSeq: 812,
    } as unknown as ResetGameResult;
    expect(resetMessages('demo', roster, result)).toEqual([
      {
        type: 'game_start',
        matchId: 'demo',
        game: 5,
        battingTeam: { id: 'MUM', name: MUMBAI.name, shortName: MUMBAI.shortName },
        bowlingTeam: { id: 'KOL', name: 'Kolkata Comets', shortName: 'KOL' },
        atSeq: 812,
      },
    ]);
  });
});

describe('stateMessage', () => {
  it('wraps the live state with atSeq = its lastSeq, and passes the bus shape check', () => {
    const state = {
      game: 2,
      innings: 1 as const,
      battingTeam: { id: 'MUM', name: 'Mumbai Monsoons', shortName: 'MUM' },
      bowlingTeam: { id: 'KOL', name: 'Kolkata Comets', shortName: 'KOL' },
      score: { runs: 41, wickets: 2, overs: '3.4', runRate: 11.18, target: null },
      requiredRate: null,
      striker: { id: 'p7', name: 'Arjun Rao', runs: 22, balls: 14 },
      nonStriker: { id: 'p2', name: 'Dev Iyer', runs: 9, balls: 8 },
      bowler: { id: 'q3', name: 'Kabir Sen', overs: '1.4', runs: 14, wickets: 1 },
      lastSeq: 1842,
      simulator: 'running' as const,
    };
    const msg = stateMessage('demo', state);
    expect(msg).toEqual({ type: 'state', matchId: 'demo', state, atSeq: 1842 });
    expect(isBusMessage(JSON.parse(JSON.stringify(msg)), 'demo')).toBe(true);
    expect(isBusMessage(msg, 'other')).toBe(false);
  });
});

describe('prediction results', () => {
  const base = (over: number, legal: number) =>
    ({
      ball: {
        seq: 77,
        gameNo: 4,
        innings: 2,
        over,
        legalInOver: legal,
        deliveryInOver: legal,
        battingTeamId: 'MUM',
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'q3',
        runsBat: 1,
        extraType: 'none',
        extraRuns: 0,
        isLegal: true,
        wicketKind: null,
        dismissedId: null,
        fielderId: null,
        score: { runs: 50, wickets: 2, overs: '5.0', runRate: 10, target: 180 },
        commentary: null,
      },
      events: [],
      next: { oversPerInnings: 20 },
    }) as unknown as WriteBallResult;

  it('no settled prediction → no results bundle', () => {
    const out = ballMessages('demo', roster, { ...base(5, 3), scored: [], voided: [] }, 1);
    expect(out.some((m) => m.type === 'prediction_results')).toBe(false);
  });

  it('scored and voided predictions travel last, in one bundle, with the API result shape', () => {
    const out = ballMessages(
      'demo',
      roster,
      {
        ...base(5, 6),
        scored: [
          { userId: 'u1', bucket: '6-10', points: 10, actualRuns: 8 },
          { userId: 'u2', bucket: '11+', points: 3, actualRuns: 8 },
        ],
        voided: [{ userId: 'u3', game: 4, innings: 2, over: 9, bucket: '0-5' }],
      },
      1,
    );
    const last = out.at(-1)!;
    expect(last).toEqual({
      type: 'prediction_results',
      matchId: 'demo',
      atSeq: 77,
      results: [
        {
          userId: 'u1',
          game: 4,
          innings: 2,
          over: 5,
          bucket: '6-10',
          status: 'scored',
          points: 10,
          actualRuns: 8,
          actualBucket: '6-10',
        },
        {
          userId: 'u2',
          game: 4,
          innings: 2,
          over: 5,
          bucket: '11+',
          status: 'scored',
          points: 3,
          actualRuns: 8,
          actualBucket: '6-10',
        },
        {
          userId: 'u3',
          game: 4,
          innings: 2,
          over: 9,
          bucket: '0-5',
          status: 'void',
          points: null,
          actualRuns: null,
          actualBucket: null,
        },
      ],
    });
    expect(isBusMessage(JSON.parse(JSON.stringify(last)), 'demo')).toBe(true);
  });

  it('an admin reset tells each voided predictor', () => {
    const out = resetMessages('demo', roster, {
      game: 5,
      battingTeam: 'MUM',
      bowlingTeam: 'KOL',
      voided: [{ userId: 'u9', game: 4, innings: 1, over: 3, bucket: '6-10' }],
      atSeq: 812,
    } as unknown as ResetGameResult);
    expect(out.map((m) => m.type)).toEqual(['game_start', 'prediction_results']);
    expect(out[1]).toMatchObject({
      atSeq: 812,
      results: [{ userId: 'u9', game: 4, innings: 1, over: 3, status: 'void', points: null }],
    });
  });
});
