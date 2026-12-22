// reports/ai-eval.md (TESTING §6.7): bars per suite, template rate, calls, tokens, cost and
// latency per agent, then every case. Written from a real run only; offline runs say so.
import type { CallLog } from './recorder.js';
import type { SuiteResult } from './suites.js';

/** Claude Opus 5.5 list prices, $ per million tokens (AGENTS §10). */
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } as const;

/** Latency budgets per agent (AGENTS §3); the Ask stages share one 4 s budget. */
const BUDGET_MS: Record<string, number> = {
  commentator: 3_000,
  moderator: 1_500,
  rechecker: 10_000,
  ask_planner: 4_000,
  ask_answerer: 4_000,
  summarizer: 20_000,
};

export function costOf(calls: CallLog[]): number {
  let usd = 0;
  for (const c of calls) {
    const u = c.usage;
    if (!u) continue;
    usd +=
      (u.input_tokens * PRICE.input +
        u.output_tokens * PRICE.output +
        (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead +
        (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite) /
      1e6;
  }
  return usd;
}

const quantile = (xs: number[], q: number) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
};

export function renderReport(input: {
  mode: 'live' | 'replay' | 'offline';
  when: Date;
  commit: string;
  promptVersions: Record<string, string>;
  results: SuiteResult[];
  calls: CallLog[];
}): string {
  const { mode, results, calls } = input;
  const judged = mode !== 'offline';
  const lines: string[] = [];
  lines.push('# AI eval report', '');
  const modeNote =
    mode === 'replay'
      ? ' (recorded responses: tests parsing and fallbacks, not the model)'
      : mode === 'offline'
        ? ' (AI off: every output is a template; bars not judged)'
        : '';
  lines.push(
    `- **Run:** ${input.when.toISOString()} · commit \`${input.commit}\` · mode **${mode}**${modeNote}`,
  );
  lines.push('- **Model:** claude-opus-5-5 for every agent');
  const prompts = Object.entries(input.promptVersions).map(([k, v]) => `${k} ${v}`);
  lines.push(`- **Prompts:** ${prompts.join(', ')}`);
  const all = results.every((r) => r.missing === 0 && r.bars.every((b) => b.pass));
  if (judged) lines.push(`- **Result:** ${all ? '✅ all bars met' : '❌ some bars missed'}`);
  lines.push('');

  lines.push('## Bars', '', '| Suite | Bar | Result | Met |', '|---|---|---|---|');
  for (const r of results) {
    for (const b of r.bars) {
      const met = judged ? (b.pass ? '✅' : '❌') : '—';
      lines.push(`| ${r.suite} | ${b.bar} | ${b.value} | ${met} |`);
    }
    if (r.missing)
      lines.push(`| ${r.suite} | recordings present | ${r.missing} cases missing | ❌ |`);
  }
  lines.push('');

  lines.push('## Fallbacks', '', '| Suite | Cases | Template / no verdict |', '|---|---|---|');
  for (const r of results) {
    lines.push(`| ${r.suite} | ${r.cases.length} | ${(100 * r.templateRate).toFixed(1)}% |`);
  }
  lines.push('');

  if (calls.length) {
    lines.push(
      '## Calls, cost and latency',
      '',
      '| Agent | Calls | Errors | Input tokens | Output tokens | Cost | p50 | p95 | Budget |',
      '|---|---|---|---|---|---|---|---|---|',
    );
    const agents = [...new Set(calls.map((c) => c.agent))].sort();
    for (const a of agents) {
      const cs = calls.filter((c) => c.agent === a);
      const ok = cs.filter((c) => c.ok);
      const ms = ok.map((c) => c.ms);
      const tokens = (k: 'input_tokens' | 'output_tokens') =>
        ok.reduce((n, c) => n + (c.usage?.[k] ?? 0), 0);
      const p95 = quantile(ms, 0.95);
      const budget = BUDGET_MS[a];
      const budgetCell = budget ? `${budget} ms ${p95 <= budget ? '✅' : '❌'}` : '—';
      lines.push(
        `| ${a} | ${cs.length} | ${cs.length - ok.length} | ${tokens('input_tokens')} | ` +
          `${tokens('output_tokens')} | $${costOf(cs).toFixed(3)} | ${quantile(ms, 0.5)} ms | ` +
          `${p95} ms | ${budgetCell} |`,
      );
    }
    const fallbackServed = calls.filter((c) => c.servedBy && c.servedBy !== 'claude-opus-5-5');
    lines.push('');
    lines.push(`Estimated cost: **$${costOf(calls).toFixed(2)}** for ${calls.length} calls.`);
    if (fallbackServed.length) {
      lines.push(`${fallbackServed.length} calls were served by a fallback model after a refusal.`);
    }
    lines.push('');
  }

  lines.push('## Cases', '');
  for (const r of results) {
    const failed = r.cases.filter((c) => !c.pass);
    lines.push(`### ${r.suite} (${r.cases.length - failed.length}/${r.cases.length} passed)`, '');
    if (failed.length) {
      lines.push('Failed:', '');
      for (const c of failed) lines.push(`- \`${c.id}\` ${c.note}`);
      lines.push('');
    }
    lines.push('<details><summary>Every case</summary>', '');
    for (const c of r.cases) lines.push(`- ${c.pass ? '✅' : '❌'} \`${c.id}\` ${c.note}`);
    lines.push('', '</details>', '');
  }
  return lines.join('\n');
}
