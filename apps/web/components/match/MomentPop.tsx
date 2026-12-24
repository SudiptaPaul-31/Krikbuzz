// The big moment (DESIGN.md Motion): a large W, 4 or 6 tile that rises from behind the score card
// for the 1.2 s moment. It sits on the right beside the batters, where the card is empty, so it
// never covers the score, the target or the over strip.
// Screen readers already hear the ball from the live feed, so the tile is hidden from them.
import type { Moment } from '@/lib/use-moment';

const GLYPH = { wicket: 'W', four: '4', six: '6' } as const;
const FILL = { wicket: 'bg-wicket', four: 'bg-four', six: 'bg-six' } as const;

export function MomentPop({ moment }: { moment: Moment | null }) {
  if (!moment) return null;
  return (
    <span
      key={`pop-${moment.ball.seq}`}
      aria-hidden="true"
      data-moment-pop={moment.kind}
      className={`animate-moment-pop pointer-events-none absolute right-4 bottom-18 -z-10 grid size-16 place-items-center rounded-card text-on-outcome shadow-raised sm:right-6 ${FILL[moment.kind]}`}
    >
      <span className="type-score">{GLYPH[moment.kind]}</span>
    </span>
  );
}
