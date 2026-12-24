// Rows of the Live feed (DESIGN.md Feed row): a delivery with its commentary, or a scorebook
// ruling for an over end, innings end or new game. Rows sit on canvas, split by hairlines.
import type { BallMessage } from '@krikbuzz/shared';
import { chipFor, dismissalLine, plainLine } from '@/lib/delivery';
import type { FeedEvent } from '@/stores/match-store';
import { DeliveryChip } from './DeliveryChip';

/** `pending`: the newest ball, whose commentary line is still on its way. */
export function BallRow({ ball, pending = false }: { ball: BallMessage; pending?: boolean }) {
  const dismissal = dismissalLine(ball);
  return (
    <li
      data-seq={ball.seq}
      data-outcome={chipFor(ball).tone}
      className="grid animate-row-in grid-cols-[44px_auto_1fr] items-start gap-3 border-b border-hairline py-3"
    >
      <span className="type-small pt-1 text-muted">{ball.display}</span>
      <DeliveryChip ball={ball} />
      <div className="min-w-0">
        {ball.commentary ? (
          <p className="animate-fade-in">{ball.commentary}</p>
        ) : pending ? (
          <span
            role="img"
            className="mt-1.5 block h-4 w-3/5 rounded-chip bg-surface-2 animate-skeleton"
            aria-label="Commentary on its way"
          />
        ) : (
          <p className="text-muted">{plainLine(ball)}</p>
        )}
        {dismissal ? <p className="type-small mt-1">{dismissal}</p> : null}
      </div>
    </li>
  );
}

const runs = (n: number) => `${n} ${n === 1 ? 'run' : 'runs'}`;

function eventText(e: Exclude<FeedEvent, { type: 'innings_summary' }>): string {
  switch (e.type) {
    case 'over_end':
      return `End of over ${e.over + 1} · ${runs(e.runs)} · ${e.score.runs}/${e.score.wickets}`;
    case 'innings_end':
      return e.target !== null
        ? `End of innings · ${e.score.runs}/${e.score.wickets} · target ${e.target}`
        : `End of innings · ${e.score.runs}/${e.score.wickets}`;
    case 'game_start':
      return `Game ${e.game} · ${e.battingTeam.shortName} bat first v ${e.bowlingTeam.shortName}`;
  }
}

/** The innings summary card (DESIGN.md Feed row): the one card in the feed. */
function SummaryCard({ event }: { event: Extract<FeedEvent, { type: 'innings_summary' }> }) {
  return (
    <li className="animate-row-in border-b border-hairline py-4">
      <article className="flex flex-col gap-3 rounded-card border border-hairline bg-surface p-4">
        <h2 className="type-display">Innings {event.innings}</h2>
        <p>{event.summary}</p>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          {event.highlights.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ol>
        <p className="type-small text-muted">Innings summary · game {event.game}</p>
      </article>
    </li>
  );
}

export function EventRow({ event }: { event: FeedEvent }) {
  if (event.type === 'innings_summary') return <SummaryCard event={event} />;
  return (
    <li className="type-label animate-row-in border-b border-hairline py-2.5 text-center text-muted">
      {eventText(event)}
    </li>
  );
}
