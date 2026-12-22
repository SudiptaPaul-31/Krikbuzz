// The innings summarizer (AGENTS §5.5, FEATURES F13): on the leader, after an innings ends, one
// structured Claude call turns the facts pack into a summary and three highlights. Every line must
// pass the verifier against the facts, or the card is the template. Stored once per innings
// (first writer wins), then broadcast as `innings_summary`. Never on the ball's path.
import { InningsSummary, type InningsSummaryMessage } from '@krikbuzz/shared';
import PQueue from 'p-queue';
import type { Logger } from '../../observability/logger.js';
import type { InningsFacts } from '../facts.js';
import type { Gateway } from '../llm.js';
import type { Prompt } from '../prompts.js';
import { summaryTemplate } from '../templates/summary.js';
import { verify } from '../verifier.js';
import { inningsFacts } from './summary/facts.js';
import type { SummaryRepo } from './summary/repo.js';

export type Card = { summary: string; highlights: string[] };

/** The model's card, or why it can't be used. Highlights must also be distinct. */
export function checkCard(
  card: Card,
  facts: InningsFacts,
): { ok: true } | { ok: false; offending: string[] } {
  const offending: string[] = [];
  for (const text of [card.summary, ...card.highlights]) {
    const v = verify(text, facts);
    if (!v.ok) offending.push(...v.offending);
  }
  if (new Set(card.highlights.map((h) => h.trim().toLowerCase())).size !== card.highlights.length) {
    offending.push('(repeated highlight)');
  }
  return offending.length ? { ok: false, offending: [...new Set(offending)] } : { ok: true };
}

export type CardResult = {
  card: Card;
  source: 'llm' | 'template';
  why?: string;
  offending?: string[];
};

/** The card for one innings: Claude's if every line passes, else the template. */
export async function writeCard(
  deps: { gateway: Pick<Gateway, 'complete'>; prompt: Prompt },
  facts: InningsFacts,
  logFields: Record<string, string | number | boolean | null> = {},
): Promise<CardResult> {
  const res = await deps.gateway.complete({
    agent: 'summarizer',
    promptVersion: deps.prompt.version,
    system: deps.prompt.text,
    messages: [{ role: 'user', content: `<facts>\n${JSON.stringify(facts)}\n</facts>` }],
    output: InningsSummary,
    logFields,
  });
  if (!res.ok) return { card: summaryTemplate(facts), source: 'template', why: res.reason };
  const candidate = {
    summary: res.value.summary.trim(),
    highlights: res.value.highlights.map((h) => h.trim()),
  };
  const check = checkCard(candidate, facts);
  if (check.ok) return { card: candidate, source: 'llm' };
  return {
    card: summaryTemplate(facts),
    source: 'template',
    why: 'verifier_fail',
    offending: check.offending,
  };
}

export function createSummarizer(deps: {
  matchId: string;
  gateway: Pick<Gateway, 'complete'>;
  prompt: Prompt;
  repo: Pick<SummaryRepo, 'innings' | 'insert' | 'missing'>;
  publish: (msg: InningsSummaryMessage) => void;
  logger: Logger;
}) {
  const log = deps.logger.child({ component: 'summarizer' });
  // One at a time: at most two innings a game, and the second must not overtake the first.
  const queue = new PQueue({ concurrency: 1 });
  const pending = new Set<string>();

  async function run(game: number, innings: 1 | 2): Promise<void> {
    const input = await deps.repo.innings(deps.matchId, game, innings);
    if (!input) return;
    const facts = inningsFacts(input);
    const asOfSeq = input.balls.at(-1)!.seq;

    const { card, source, why, offending } = await writeCard(deps, facts, {
      game,
      innings,
      asOfSeq,
    });

    const written = await deps.repo.insert(deps.matchId, {
      game,
      innings,
      ...card,
      source,
      asOfSeq,
    });
    // The model's text is never logged, only where the card came from and why.
    log.info({ game, innings, asOfSeq, source, why, offending, written }, 'innings summary');
    if (written) {
      deps.publish({
        type: 'innings_summary',
        matchId: deps.matchId,
        game,
        innings,
        ...card,
        atSeq: asOfSeq,
      });
    }
  }

  function enqueue(game: number, innings: 1 | 2): void {
    const key = `${game}:${innings}`;
    if (pending.has(key)) return;
    pending.add(key);
    queue
      .add(() => run(game, innings))
      .catch((err: unknown) => log.warn({ err, game, innings }, 'innings summary failed'))
      .finally(() => pending.delete(key));
  }

  return {
    enqueue,
    /** On becoming leader: summarise finished innings a previous leader left without a card. */
    async catchUp(): Promise<void> {
      try {
        for (const m of await deps.repo.missing(deps.matchId)) enqueue(m.game, m.innings);
      } catch (err) {
        log.warn({ err }, 'could not look for missing summaries');
      }
    },
    /** Resolves when every queued summary is written. Shutdown caps the wait. */
    drain: (): Promise<void> => queue.onIdle(),
  };
}

export type Summarizer = ReturnType<typeof createSummarizer>;
