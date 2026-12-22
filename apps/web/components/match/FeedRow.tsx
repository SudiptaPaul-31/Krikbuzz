// Rows of the Live feed (DESIGN.md Feed row): a delivery with its commentary, or a scorebook
// ruling for an over end, innings end or new game. Rows sit on canvas, split by hairlines.
import type { BallMessage } from '@krikbuzz/shared';
import { dismissalLine, plainLine } from '@/lib/delivery';
import type { FeedEvent } from '@/stores/match-store';
import { DeliveryChip } from './DeliveryChip';

export function BallRow({ ball }: { ball: BallMessage }) {
  const dismissal = dismissalLine(ball);
  return (
    <li className="grid animate-row-in grid-cols-[44px_auto_1fr] items-start gap-3 border-b border-hairline py-3">
      <span className="type-small pt-1 text-muted">{ball.display}</span>
      <DeliveryChip ball={ball} />
      <div className="min-w-0">
        {ball.commentary ? (
          <p>{ball.commentary}</p>
        ) : (
          <p className="text-muted">{plainLine(ball)}</p>
        )}
        {dismissal ? <p className="type-small mt-1">{dismissal}</p> : null}
      </div>
    </li>
  );
}

const runs = (n: number) => `${n} ${n === 1 ? 'run' : 'runs'}`;

function eventText(e: FeedEvent): string {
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

export function EventRow({ event }: { event: FeedEvent }) {
  return (
    <li className="type-label animate-row-in border-b border-hairline py-2.5 text-center text-muted">
      {eventText(event)}
    </li>
  );
}
