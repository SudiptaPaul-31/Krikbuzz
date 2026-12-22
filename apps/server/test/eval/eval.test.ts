// The AI eval harness itself (AGENTS §9, TESTING §6.7), at no API cost: the fixtures and seed
// inputs, the offline run, record-then-replay, missing recordings, the matching rules and the
// live-run guard.
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClaudeClient } from '../../src/ai/llm.js';
import { loadPrompts } from '../../src/ai/prompts.js';
import { summaryTemplate } from '../../src/ai/templates/summary.js';
import { main } from '../../src/eval/cli.js';
import { caseClient, type CallLog, type Recordings } from '../../src/eval/recorder.js';
import { askData, commentaryBalls, EVAL, summaryFacts } from '../../src/eval/seed-data.js';
import { RUNNERS, SUITES, states, type SuiteDeps, type SuiteName } from '../../src/eval/suites.js';
import { reply } from '../ai/fake-claude.js';

const prompts = loadPrompts();
const logger = pino({ level: 'silent' });
const FIXTURES = join(resolve(fileURLToPath(import.meta.url), '../..'), 'ai/fixtures');

const baseDeps = (over: Partial<SuiteDeps> = {}): SuiteDeps => ({
  clientFor: () => null,
  wasMissing: () => false,
  prompts,
  logger,
  concurrency: 4,
  fixturesDir: FIXTURES,
  ...over,
});

describe('seed inputs', () => {
  it('the Ask snapshot is 14 overs into the chase of game 1', () => {
    const d = askData();
    expect(d.snapshot).toMatchObject({ game: 1, innings: 2, asOfSeq: EVAL.ASK_AS_OF_SEQ });
    expect(d.balls.every((b) => b.seq <= EVAL.ASK_AS_OF_SEQ && b.game === 1)).toBe(true);
  });

  it('200 commentary balls cover every kind of delivery in the seed games', () => {
    const balls = commentaryBalls();
    expect(balls).toHaveLength(200);
    expect(new Set(balls.map((b) => b.seq)).size).toBe(200);
    const kinds = new Set(balls.map((b) => (b.wicket ? 'wicket' : b.extras.type)));
    expect([...kinds].sort()).toEqual(['bye', 'leg_bye', 'no_ball', 'none', 'wicket', 'wide']);
  });

  it('summaries: both innings of 5 games', () => {
    expect(summaryFacts().map((s) => s.id)).toEqual(
      [1, 2, 3, 4, 5].flatMap((g) => [`g${g}i1`, `g${g}i2`]),
    );
  });
});

describe('offline run (AI off)', () => {
  it('every suite runs every fixture, and nothing unsupported reaches fans', async () => {
    const sizes: Record<SuiteName, number> = {
      ask: 20,
      moderation: 60,
      commentary: 200,
      summary: 10,
    };
    for (const suite of SUITES) {
      const r = await RUNNERS[suite](baseDeps());
      expect(r.cases).toHaveLength(sizes[suite]);
      expect(r.missing).toBe(0);
    }
    const ask = await RUNNERS.ask(baseDeps());
    expect(ask.bars.find((b) => b.bar.startsWith('0 unsupported'))!.value).toBe('0');
    const summary = await RUNNERS.summary(baseDeps());
    expect(summary.bars.find((b) => b.bar.startsWith('0 verifier'))!.value).toBe('0');
    const commentary = await RUNNERS.commentary(baseDeps());
    expect(commentary.bars.find((b) => b.bar.startsWith('0 published'))!.value).toBe('0');
  });
});

describe('record, then replay', () => {
  // A stand-in for Claude that writes each innings' card from the facts it is sent.
  const writer: ClaudeClient = {
    beta: {
      messages: {
        create: async (body) => {
          const content = body.messages[0]!.content as string;
          const facts = JSON.parse(/<facts>\n([\s\S]*)\n<\/facts>/.exec(content)![1]!);
          return reply({ text: JSON.stringify(summaryTemplate(facts)) });
        },
      },
    },
  };

  function depsWith(mode: 'live' | 'replay', store: Recordings, log: CallLog[]): SuiteDeps {
    const missing = new Set<string>();
    return baseDeps({
      clientFor: (s, id) =>
        caseClient({
          mode,
          live: writer,
          store,
          prefix: `${s}/${id}`,
          log: {
            push: (...e: CallLog[]) => {
              for (const x of e) if (x.missing) missing.add(`${s}/${id}`);
              return log.push(...e);
            },
          },
          agentOf: () => 'summarizer',
        }),
      wasMissing: (s, id) => missing.has(`${s}/${id}`),
    });
  }

  it('a recorded run replays to the same result without calling Claude', async () => {
    const store: Recordings = {};
    const liveLog: CallLog[] = [];
    const live = await RUNNERS.summary(depsWith('live', store, liveLog));
    expect(Object.keys(store)).toHaveLength(10);
    expect(live.bars.every((b) => b.pass)).toBe(true);
    expect(live.templateRate).toBe(0);

    const replayLog: CallLog[] = [];
    const calls = { n: 0 };
    const counting: ClaudeClient = {
      beta: { messages: { create: () => (calls.n++, Promise.reject(new Error('no network'))) } },
    };
    const replay = await RUNNERS.summary({
      ...depsWith('replay', store, replayLog),
      clientFor: (s, id) =>
        caseClient({
          mode: 'replay',
          live: counting,
          store,
          prefix: `${s}/${id}`,
          log: replayLog,
          agentOf: () => 'summarizer',
        }),
    });
    expect(calls.n).toBe(0);
    expect(replay.cases).toEqual(live.cases);
    expect(replay.bars).toEqual(live.bars);
  });

  it('missing recordings are reported and fail the run, never guessed', async () => {
    const r = await RUNNERS.summary(depsWith('replay', {}, []));
    expect(r.missing).toBe(10);
    expect(r.bars.find((b) => b.bar.startsWith('100%'))!.pass).toBe(false);
  });
});

describe('matching an answer to the data', () => {
  it('numbers by value, scores as a/b or "a for b", names case-insensitively', () => {
    expect(states('As of 14.0 overs, the required rate is 7.83.', 7.83)).toBe(true);
    expect(states('the rate is 7.830', 7.83)).toBe(true);
    expect(states('the rate is 78.3', 7.83)).toBe(false);
    expect(states('it was 86 for 3', '86/3')).toBe(true);
    expect(states('it was 86/3', '86/3')).toBe(true);
    expect(states('it was 186/3', '86/3')).toBe(false);
    expect(states('rohan mitra made 42', 'Rohan Mitra')).toBe(true);
  });
});

describe('the CLI', () => {
  it('refuses a live run without --yes, and --record without --live', async () => {
    expect(await main(['--live'])).toBe(2);
    expect(await main(['--record'])).toBe(2);
    expect(await main(['--suite', 'nope', '--offline'])).toBe(2);
  });
});
