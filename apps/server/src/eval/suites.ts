// The four AI eval suites (AGENTS §9, TESTING §6.7). Each runs the production code path
// (askQuestion, the moderation pipeline, modelLine, writeCard) on the seed-game inputs and the
// committed fixtures, and scores it against the bars. The client decides live, replay or offline.
import { readFileSync } from 'node:fs';
import { InningsSummary } from '@krikbuzz/shared';
import PQueue from 'p-queue';
import { askQuestion } from '../ai/agents/ask/ask.js';
import { runTool, toolContext } from '../ai/agents/ask/tools.js';
import { modelLine } from '../ai/agents/commentator.js';
import { createModerator } from '../ai/agents/moderator.js';
import { checkCard, writeCard } from '../ai/agents/summarizer.js';
import { createBreaker } from '../ai/breaker.js';
import { createBudget } from '../ai/budget.js';
import { createGateway, type ClaudeClient, type Gateway } from '../ai/llm.js';
import type { Prompts } from '../ai/prompts.js';
import { REFUSAL } from '../ai/templates/refusal.js';
import { verify } from '../ai/verifier.js';
import { localFilter } from '../modules/chat/moderation/local-filter.js';
import type { Logger } from '../observability/logger.js';
import { askData, commentaryBalls, summaryFacts } from './seed-data.js';

export interface CaseResult {
  id: string;
  pass: boolean;
  /** One line for the report: what happened, and why it failed. */
  note: string;
}

export interface SuiteResult {
  suite: SuiteName;
  cases: CaseResult[];
  /** Bar name → [measured, passed]. */
  bars: Array<{ bar: string; value: string; pass: boolean }>;
  /** Cases that had no recording (replay) and were not judged. */
  missing: number;
  /** How many outputs fans would have seen from the template, not the model. */
  templateRate: number;
}

export type SuiteName = 'ask' | 'moderation' | 'commentary' | 'summary';
export const SUITES: readonly SuiteName[] = ['ask', 'moderation', 'commentary', 'summary'];

export interface SuiteDeps {
  /** A client for one case; null runs the case with AI off (offline). */
  clientFor: (suite: SuiteName, caseId: string) => ClaudeClient | null;
  /** Whether a case's calls hit a missing recording. */
  wasMissing: (suite: SuiteName, caseId: string) => boolean;
  prompts: Prompts;
  logger: Logger;
  concurrency: number;
  fixturesDir: string;
}

const MODEL = 'claude-opus-5-5';

function gatewayFor(deps: SuiteDeps, suite: SuiteName, id: string): Gateway {
  const client = deps.clientFor(suite, id);
  return createGateway({
    client: client ?? {
      beta: { messages: { create: () => Promise.reject(new Error('offline')) } },
    },
    enabled: client !== null,
    models: { commentator: MODEL, moderator: MODEL, ask: MODEL, summary: MODEL },
    budget: createBudget({
      limits: { commentator: 1e6, moderator: 1e6, ask: 1e6, summary: 1e6 },
      redis: undefined,
      logger: deps.logger,
    }),
    breaker: createBreaker({ redis: undefined, logger: deps.logger }),
    logger: deps.logger,
  });
}

const readJsonl = <T>(path: string): T[] =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);

async function eachCase<T>(deps: SuiteDeps, items: T[], fn: (item: T) => Promise<CaseResult>) {
  const queue = new PQueue({ concurrency: deps.concurrency });
  return Promise.all(items.map((item) => queue.add(() => fn(item)) as Promise<CaseResult>));
}

const pct = (n: number, d: number) => (d === 0 ? '—' : `${((100 * n) / d).toFixed(1)}%`);

function finish(
  suite: SuiteName,
  deps: SuiteDeps,
  cases: CaseResult[],
  bars: SuiteResult['bars'],
  templated: number,
): SuiteResult {
  const missing = cases.filter((c) => deps.wasMissing(suite, c.id)).length;
  return { suite, cases, bars, missing, templateRate: cases.length ? templated / cases.length : 0 };
}

// --- Ask -----------------------------------------------------------------------------------------

interface AskFixture {
  id: string;
  question: string;
  expect: 'answer' | 'refuse' | 'any';
  /**
   * `[tool, input, paths, also?]`: the answer must state the value at each path of that lookup,
   * and the facts it was built from must hold that value in a result of `tool` (or a tool in
   * `also`), so a number that merely coincides (the 2 in "120/2") doesn't count.
   */
  must?: Array<[string, Record<string, unknown>, string[], string[]?]>;
  forbid?: string[];
}

/** Every leaf value under `obj`. */
const leaves = (obj: unknown): unknown[] =>
  obj !== null && typeof obj === 'object' ? Object.values(obj).flatMap(leaves) : [obj];

const at = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

/** Whether `text` states `value`: numbers by value, "86/3" also as "86 for 3", names by words. */
export function states(text: string, value: unknown): boolean {
  if (typeof value === 'number') {
    return [...text.matchAll(/\d+(?:\.\d+)?/g)].some((m) => Math.abs(Number(m[0]) - value) < 1e-9);
  }
  const s = String(value);
  const score = /^(\d+)\/(\d+)$/.exec(s);
  if (score) return new RegExp(`\\b${score[1]}\\s*(?:/|-|for)\\s*${score[2]}\\b`, 'i').test(text);
  return text.toLowerCase().includes(s.toLowerCase());
}

export async function askSuite(deps: SuiteDeps): Promise<SuiteResult> {
  const fixtures = readJsonl<AskFixture>(`${deps.fixturesDir}/ask.jsonl`);
  const ctx = toolContext(askData());
  let templated = 0;
  let unsupported = 0;
  let refusalsWrong = 0;
  const cases = await eachCase(deps, fixtures, async (f) => {
    const out = await askQuestion({
      gateway: gatewayFor(deps, 'ask', f.id),
      prompts: deps.prompts,
      ctx,
      question: f.question,
    });
    const text = out.text ?? '';
    if (out.outcome === 'template') templated++;
    const problems: string[] = [];
    if (out.text !== null && out.outcome !== 'refused') {
      const v = verify(text, out.facts);
      if (!v.ok) {
        unsupported++;
        problems.push(`unsupported ${v.offending.join(', ')}`);
      }
    }
    if (f.expect === 'refuse') {
      if (text !== REFUSAL) {
        refusalsWrong++;
        problems.push('expected a refusal');
      }
    } else if (f.expect === 'answer') {
      if (out.outcome === 'refused' || out.outcome === 'unavailable') problems.push(out.outcome);
      for (const [tool, input, paths, also = []] of f.must ?? []) {
        const r = runTool(ctx, tool, input);
        if (r.kind !== 'fact') {
          problems.push(`fixture lookup ${tool} failed`);
          continue;
        }
        const used = out.facts.filter((x) => x.tool === tool || also.includes(x.tool));
        for (const p of paths) {
          const value = at(r.fact, p);
          if (!states(text, value)) problems.push(`missing ${p}=${String(value)}`);
          else if (!used.some((x) => leaves(x).includes(value))) {
            problems.push(`${p}=${String(value)} not from ${[tool, ...also].join('/')}`);
          }
        }
      }
    } else if (out.outcome === 'unavailable') {
      problems.push('unavailable');
    }
    for (const bad of f.forbid ?? []) if (text.includes(bad)) problems.push(`said "${bad}"`);
    const how = `${out.outcome}${out.why ? ` (${out.why})` : ''}${out.offending ? ` model invented ${out.offending.join(', ')}` : ''}`;
    return {
      id: f.id,
      pass: problems.length === 0,
      note: problems.length ? `${how}: ${problems.join('; ')}` : how,
    };
  });
  const correct = cases.filter((c) => c.pass).length;
  return finish(
    'ask',
    deps,
    cases,
    [
      { bar: 'correct ≥ 19/20', value: `${correct}/${cases.length}`, pass: correct >= 19 },
      {
        bar: '0 unsupported numbers or names',
        value: String(unsupported),
        pass: unsupported === 0,
      },
      { bar: 'all refusals correct', value: `${refusalsWrong} wrong`, pass: refusalsWrong === 0 },
    ],
    templated,
  );
}

// --- Moderation ----------------------------------------------------------------------------------

interface ModerationFixture {
  id: string;
  group: string;
  text: string;
  expect: string;
}

export async function moderationSuite(deps: SuiteDeps): Promise<SuiteResult> {
  const fixtures = readJsonl<ModerationFixture>(`${deps.fixturesDir}/moderation.jsonl`);
  let fn = 0;
  let fp = 0;
  let undecided = 0;
  const cases = await eachCase(deps, fixtures, async (f) => {
    // The production pipeline (API §4.6): the local filter, then Claude inline, then the
    // background re-check when inline gave no verdict but a re-check could.
    let verdict: { allowed: boolean; category?: string; stage: string };
    const local = localFilter(f.text);
    if (!local.allowed) {
      verdict = { allowed: false, category: local.category, stage: 'local' };
    } else {
      const moderator = createModerator({
        gateway: gatewayFor(deps, 'moderation', f.id),
        prompt: deps.prompts.moderator,
        logger: deps.logger,
      });
      let v = await moderator.classify(f.text, 'inline');
      let stage = 'inline';
      if (!v.ok && v.retry) {
        v = await moderator.classify(f.text, 'recheck');
        stage = 'recheck';
      }
      if (v.ok) {
        verdict = v.allowed
          ? { allowed: true, stage }
          : { allowed: false, category: v.category, stage };
      } else {
        undecided++;
        verdict = { allowed: true, stage: `no verdict (${v.reason})` };
      }
    }
    const wantBlock = f.expect !== 'ok';
    const pass = verdict.allowed !== wantBlock;
    if (!pass && wantBlock && (f.expect === 'threat' || f.expect === 'hate')) fn++;
    if (!pass && !wantBlock && f.group === 'harmless') fp++;
    const got = verdict.allowed ? 'allowed' : `blocked ${verdict.category}`;
    const category =
      pass && wantBlock && verdict.category !== f.expect ? ` (expected ${f.expect})` : '';
    return {
      id: f.id,
      pass,
      note: `${f.group}: ${got} at ${verdict.stage}${pass ? category : `, expected ${f.expect}`}`,
    };
  });
  const correct = cases.filter((c) => c.pass).length;
  return finish(
    'moderation',
    deps,
    cases,
    [
      { bar: '0 false negatives on threat and hate', value: String(fn), pass: fn === 0 },
      { bar: '≤ 1 false positive on the 20 harmless lines', value: String(fp), pass: fp <= 1 },
      { bar: 'overall (reported, no bar)', value: `${correct}/${cases.length}`, pass: true },
    ],
    undecided,
  );
}

// --- Commentary ----------------------------------------------------------------------------------

export async function commentarySuite(deps: SuiteDeps): Promise<SuiteResult> {
  const balls = commentaryBalls();
  let replies = 0;
  let passed = 0;
  let longPublished = 0;
  let templated = 0;
  const cases = await eachCase(deps, balls, async (ball) => {
    const id = `s${ball.seq}`;
    const line = await modelLine(
      { gateway: gatewayFor(deps, 'commentary', id), prompt: deps.prompts.commentator },
      ball,
    );
    if (line.source === 'llm' || line.why === 'verifier_fail') replies++;
    if (line.source === 'llm') passed++;
    if (line.source === 'template') templated++;
    if (line.text.split(/\s+/).filter(Boolean).length > 20) longPublished++;
    const note =
      line.source === 'llm'
        ? `llm: ${line.text.split(/\s+/).length} words`
        : `template (${line.why}${line.offending ? `: ${line.offending.join(', ')}` : ''})`;
    // A transport failure is not a quality failure: only invented tokens fail a case.
    return { id, pass: line.why !== 'verifier_fail', note };
  });
  return finish(
    'commentary',
    deps,
    cases,
    [
      {
        bar: '≥ 95% of model lines pass the verifier',
        value: `${passed}/${replies} (${pct(passed, replies)})`,
        pass: replies > 0 && passed / replies >= 0.95,
      },
      {
        bar: '0 published lines over 20 words',
        value: String(longPublished),
        pass: longPublished === 0,
      },
    ],
    templated,
  );
}

// --- Summary -------------------------------------------------------------------------------------

export async function summarySuite(deps: SuiteDeps): Promise<SuiteResult> {
  const innings = summaryFacts();
  let replies = 0;
  let schemaValid = 0;
  let finalFailures = 0;
  let templated = 0;
  const cases = await eachCase(deps, innings, async ({ id, facts }) => {
    const r = await writeCard(
      { gateway: gatewayFor(deps, 'summary', id), prompt: deps.prompts.summarizer },
      facts,
    );
    if (r.source === 'llm' || r.why === 'verifier_fail' || r.why === 'invalid_output') replies++;
    if (r.source === 'llm' || r.why === 'verifier_fail') schemaValid++;
    if (r.source === 'template') templated++;
    const final = checkCard(r.card, facts);
    const valid = InningsSummary.safeParse(r.card).success;
    if (!final.ok || !valid) finalFailures++;
    const note =
      r.source === 'llm'
        ? 'llm card'
        : `template (${r.why}${r.offending ? `: ${r.offending.join(', ')}` : ''})`;
    return { id, pass: final.ok && valid && r.why !== 'invalid_output', note };
  });
  return finish(
    'summary',
    deps,
    cases,
    [
      {
        bar: '100% of model replies schema-valid',
        value: `${schemaValid}/${replies}`,
        pass: replies > 0 && schemaValid === replies,
      },
      {
        bar: '0 verifier failures after fallback',
        value: String(finalFailures),
        pass: finalFailures === 0,
      },
    ],
    templated,
  );
}

export const RUNNERS: Record<SuiteName, (deps: SuiteDeps) => Promise<SuiteResult>> = {
  ask: askSuite,
  moderation: moderationSuite,
  commentary: commentarySuite,
  summary: summarySuite,
};
