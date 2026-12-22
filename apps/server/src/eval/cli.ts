// `pnpm eval:ai` (AGENTS §9, TESTING §6.7): runs the AI eval suites and writes
// reports/ai-eval.md.
//
//   pnpm eval:ai                       replay the committed recordings (free; what PR CI runs)
//   pnpm eval:ai --offline             AI off: checks fixtures and fallbacks only (free)
//   pnpm eval:ai --live --yes          call Claude (spends API credit)
//   pnpm eval:ai --live --yes --record also refresh test/ai/recordings/
//   --suite ask|moderation|commentary|summary (repeatable), --concurrency <n>
//
// Exit code: 0 when every judged bar is met, 1 otherwise, 2 for a usage or credential problem.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { pino } from 'pino';
import { createClaudeClient, type ClaudeClient } from '../ai/llm.js';
import { loadPrompts, PROMPT_NAMES, type Prompts } from '../ai/prompts.js';
import { caseClient, type CallLog, type Recordings } from './recorder.js';
import { renderReport } from './report.js';
import { RUNNERS, SUITES, type SuiteName, type SuiteResult } from './suites.js';

const SERVER = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = resolve(SERVER, '../..');
const FIXTURES = join(SERVER, 'test/ai/fixtures');
const RECORDINGS = join(SERVER, 'test/ai/recordings');
const REPORT = join(ROOT, 'reports/ai-eval.md');

/** Rough cost of a full live run from the AGENTS §10 per-call estimates, when no report exists. */
const ROUGH_ESTIMATE_USD = 2;

type Body = Parameters<ClaudeClient['beta']['messages']['create']>[0];

function agentNamer(prompts: Prompts) {
  const byText = new Map<string, string>(
    PROMPT_NAMES.map((n) => [prompts[n].text, n.replace('-', '_')]),
  );
  return (body: Body): string => {
    const system =
      typeof body.system === 'string'
        ? body.system
        : (body.system ?? []).map((b) => ('text' in b ? b.text : '')).join('');
    const name = byText.get(system) ?? 'unknown';
    const effort = (body as { output_config?: { effort?: string } }).output_config?.effort;
    return name === 'moderator' && effort === 'medium' ? 'rechecker' : name;
  };
}

function lastCost(): string | null {
  if (!existsSync(REPORT)) return null;
  const m = /Estimated cost: \*\*\$([\d.]+)\*\*/.exec(readFileSync(REPORT, 'utf8'));
  return m ? m[1]! : null;
}

function commit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      live: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      record: { type: 'boolean', default: false },
      offline: { type: 'boolean', default: false },
      suite: { type: 'string', multiple: true },
      concurrency: { type: 'string', default: '4' },
      out: { type: 'string', default: REPORT },
    },
  });
  const mode = values.offline ? 'offline' : values.live ? 'live' : 'replay';
  const suites = (values.suite ?? [...SUITES]) as SuiteName[];
  const unknown = suites.filter((s) => !SUITES.includes(s));
  if (unknown.length) {
    console.error(`Unknown suite: ${unknown.join(', ')}. Choose from ${SUITES.join(', ')}.`);
    return 2;
  }
  if (values.record && mode !== 'live') {
    console.error('--record needs --live: recordings come only from real responses.');
    return 2;
  }
  if (mode === 'live' && !values.yes) {
    const last = lastCost();
    console.error(
      'A live eval calls Claude and spends API credit ' +
        (last
          ? `(the last full run cost about $${last}). `
          : `(about $${ROUGH_ESTIMATE_USD} for every suite). `) +
        'Add --yes to run it.',
    );
    return 2;
  }

  const prompts = loadPrompts();
  const logger = pino({ level: 'silent' });
  const calls: CallLog[] = [];
  const store: Record<SuiteName, Recordings> = {
    ask: {},
    moderation: {},
    commentary: {},
    summary: {},
  };
  if (mode === 'replay') {
    for (const s of suites) {
      const file = join(RECORDINGS, `${s}.json`);
      if (existsSync(file)) store[s] = JSON.parse(readFileSync(file, 'utf8')) as Recordings;
    }
  }
  let live: ClaudeClient | undefined;
  if (mode === 'live') {
    try {
      live = createClaudeClient();
    } catch (err) {
      console.error(`No Claude credential: ${(err as Error).message}`);
      console.error('Sign in with `ant auth login`, or set ANTHROPIC_API_KEY.');
      return 2;
    }
  }
  const agentOf = agentNamer(prompts);
  const missing = new Set<string>();

  const results: SuiteResult[] = [];
  for (const suite of suites) {
    const started = Date.now();
    process.stderr.write(`${suite}: running (${mode})…\n`);
    const result = await RUNNERS[suite]({
      clientFor: (s, id) => {
        if (mode === 'offline') return null;
        return caseClient({
          mode: mode === 'live' ? 'live' : 'replay',
          ...(live ? { live } : {}),
          store: store[s],
          prefix: `${s}/${id}`,
          log: {
            push: (...entries: CallLog[]) => {
              for (const e of entries) if (e.missing) missing.add(`${s}/${id}`);
              return calls.push(...entries);
            },
          },
          agentOf,
        });
      },
      wasMissing: (s, id) => missing.has(`${s}/${id}`),
      prompts,
      logger,
      concurrency: Math.max(1, Number(values.concurrency) || 4),
      fixturesDir: FIXTURES,
    });
    results.push(result);
    const met = result.bars.every((b) => b.pass) && result.missing === 0;
    process.stderr.write(
      `${suite}: ${result.cases.filter((c) => c.pass).length}/${result.cases.length} cases, ` +
        `${mode === 'offline' ? 'not judged' : met ? 'bars met' : 'bars MISSED'} ` +
        `(${((Date.now() - started) / 1000).toFixed(1)} s)\n`,
    );
  }

  if (calls.some((c) => c.error === 'auth')) {
    console.error('Claude rejected the credential (401). Nothing was recorded.');
    console.error('Sign in with `ant auth login`, or set ANTHROPIC_API_KEY.');
    return 2;
  }

  const report = renderReport({
    mode,
    when: new Date(),
    commit: commit(),
    promptVersions: Object.fromEntries(PROMPT_NAMES.map((n) => [n, prompts[n].version])),
    results,
    calls,
  });
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, `${report}\n`);
  process.stderr.write(`Report: ${values.out}\n`);

  if (values.record) {
    mkdirSync(RECORDINGS, { recursive: true });
    for (const s of suites) {
      const sorted = Object.fromEntries(
        Object.entries(store[s]).sort(([a], [b]) => a.localeCompare(b)),
      );
      writeFileSync(join(RECORDINGS, `${s}.json`), `${JSON.stringify(sorted, null, 1)}\n`);
    }
    process.stderr.write(`Recordings: ${RECORDINGS}\n`);
  }

  if (mode === 'offline') return 0;
  return results.every((r) => r.missing === 0 && r.bars.every((b) => b.pass)) ? 0 : 1;
}
