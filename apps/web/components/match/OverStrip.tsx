// Six pips for the over in progress and, beneath them, the last six deliveries
// (DESIGN.md Scoreboard header, row 4).
import type { BallMessage } from '@krikbuzz/shared';
import { chipFor } from '@/lib/delivery';
import { DeliveryChip } from './DeliveryChip';
import type { UmpireSignal as Signal } from '@/lib/umpire-signal';
import { UmpireSignal } from './UmpireSignal';
import { WicketWalk } from './WicketWalk';

const PIP = { four: 'bg-four', six: 'bg-six', wicket: 'bg-wicket' } as const;

export function OverStrip({
  over,
  recent,
  walk = null,
  umpire = null,
}: {
  over: BallMessage[];
  recent: BallMessage[];
  /** The wicket walk on top of the pips (DESIGN.md Motion), while it plays. */
  walk?: { seq: number; duck: boolean } | null;
  /** The umpire's wide or no-ball signal over the pips (DESIGN.md Motion), while it shows. */
  umpire?: { seq: number; signal: Signal } | null;
}) {
  const legal = over.filter((b) => b.isLegal);
  const overNo = over[0] ? over[0].over + 1 : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <UmpireSignal shown={umpire} />
        <WicketWalk walk={walk} />
        <div
          className="flex gap-1"
          role="img"
          aria-label={overNo ? `Over ${overNo}: ${legal.length} of 6 balls bowled` : 'No balls yet'}
        >
          {Array.from({ length: 6 }, (_, i) => {
            const ball = legal[i];
            const tone = ball ? chipFor(ball).tone : null;
            const colour =
              tone === 'four' || tone === 'six' || tone === 'wicket'
                ? PIP[tone]
                : ball
                  ? 'bg-ink'
                  : 'bg-faint';
            return <span key={i} className={`h-1 flex-1 rounded-[2px] ${colour}`} />;
          })}
        </div>
      </div>
      <ol className="flex gap-1.5" aria-label="Last six deliveries">
        {recent.map((b) => (
          <li key={b.seq} className="animate-chip-in">
            <DeliveryChip ball={b} />
          </li>
        ))}
      </ol>
    </div>
  );
}
