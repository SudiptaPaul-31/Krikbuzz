// One delivery as a text chip (DESIGN.md Delivery chip). Colour is earned by a boundary or a
// wicket; extras are outlined; every chip has its outcome in words for screen readers.
import type { WireBall } from '@krikbuzz/shared';
import { chipFor, type ChipTone } from '@/lib/delivery';

const TONE: Record<ChipTone, string> = {
  dot: 'bg-surface-2 text-muted',
  runs: 'bg-surface-2 text-ink',
  four: 'bg-four text-on-outcome animate-boundary',
  six: 'bg-six text-on-outcome animate-boundary',
  wicket: 'bg-wicket text-on-outcome',
  extra: 'border border-hairline text-muted',
};

export function DeliveryChip({ ball, className = '' }: { ball: WireBall; className?: string }) {
  const chip = chipFor(ball);
  return (
    <span
      role="img"
      data-chip={chip.tone}
      aria-label={chip.label}
      className={`inline-grid h-7 min-w-7 shrink-0 place-items-center rounded-chip px-1.5 text-[13px] leading-none font-bold ${TONE[chip.tone]} ${className}`}
    >
      {chip.text}
    </span>
  );
}
