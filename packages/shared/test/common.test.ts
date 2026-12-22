import { describe, expect, it } from 'vitest';
import {
  BUCKET_RANGES,
  Bucket,
  ExtraType,
  MatchId,
  PlayerRef,
  QueryInt,
  RATE_LIMITS,
  Seq,
  TeamId,
  WicketKind,
} from '../src/index.js';

describe('ids', () => {
  it.each(['demo', 'ipl-final-2026', 'a'])('accepts match id %s', (id) => {
    expect(MatchId.safeParse(id).success).toBe(true);
  });
  it.each(['Demo', 'demo match', '', 'x'.repeat(33), 'demo;drop'])('rejects match id %j', (id) => {
    expect(MatchId.safeParse(id).success).toBe(false);
  });
  it('accepts team ids like MUM and rejects lower case', () => {
    expect(TeamId.safeParse('MUM').success).toBe(true);
    expect(TeamId.safeParse('mum').success).toBe(false);
  });
  it('player refs have exactly id and name', () => {
    expect(PlayerRef.safeParse({ id: 'p7', name: 'Arjun Rao' }).success).toBe(true);
    expect(PlayerRef.safeParse({ id: 'p7', name: 'Arjun Rao', team: 'MUM' }).success).toBe(false);
  });
});

describe('QueryInt (API §2.1)', () => {
  it.each([
    ['0', 0],
    ['42', 42],
    ['5000', 5000],
  ])('parses %j as %d', (raw, value) => {
    expect(QueryInt.parse(raw)).toBe(value);
  });
  it.each(['1.5', '-1', 'abc', '', ' 1', '1e3', '01', '0x10', '9'.repeat(20)])(
    'rejects %j',
    (raw) => {
      expect(QueryInt.safeParse(raw).success).toBe(false);
    },
  );
});

describe('seq', () => {
  it('is a positive integer', () => {
    expect(Seq.safeParse(1).success).toBe(true);
    expect(Seq.safeParse(0).success).toBe(false);
    expect(Seq.safeParse(1.5).success).toBe(false);
  });
});

describe('cricket enums match DATABASE.md CHECK constraints', () => {
  it('buckets', () => expect(Bucket.options).toEqual(['0-5', '6-10', '11+']));
  it('extras', () =>
    expect(ExtraType.options).toEqual(['none', 'wide', 'no_ball', 'bye', 'leg_bye']));
  it('wicket kinds', () =>
    expect(WicketKind.options).toEqual([
      'bowled',
      'caught',
      'lbw',
      'run_out',
      'stumped',
      'hit_wicket',
    ]));
});

describe('bucket ranges', () => {
  it('cover every run total from 0 upward with no gaps or overlaps', () => {
    const owners = (runs: number) =>
      Bucket.options.filter((b) => {
        const { min, max } = BUCKET_RANGES[b];
        return runs >= min && (max === null || runs <= max);
      });
    for (let runs = 0; runs <= 40; runs++) expect(owners(runs)).toHaveLength(1);
  });
});

describe('rate limits', () => {
  it('match API §7 for the graded routes', () => {
    expect(RATE_LIMITS.LOGIN_PER_IP).toEqual({ limit: 10, windowMs: 60_000 });
    expect(RATE_LIMITS.CHAT_PER_USER).toEqual({ limit: 5, windowMs: 10_000 });
    expect(RATE_LIMITS.ASK_PER_USER).toEqual({ limit: 10, windowMs: 60_000 });
  });
});
