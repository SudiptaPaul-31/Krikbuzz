'use client';
// The umpire's signal (DESIGN.md Motion): on a live wide or no-ball the umpire rises over the
// middle of the over track and raises the signal, one arm straight out for a no-ball, both arms
// out for a wide, with a small label, then sinks away. Transform and opacity only; taps pass
// through; hidden from screen readers (the feed announces the extra); not shown under reduced
// motion. Colours are the --figure-* tokens, the same in both themes.
import type { UmpireSignal as Signal } from '@/lib/umpire-signal';

const LINE = { stroke: 'var(--figure-line)', strokeWidth: 0.8 } as const;

function Arm({ side, raised }: { side: 'left' | 'right'; raised: boolean }) {
  const right = side === 'right';
  // Drawn pointing straight out; a raised arm swings up from the side into place.
  return (
    <g
      className={raised ? (right ? 'umpire-arm-r' : 'umpire-arm-l') : undefined}
      style={raised ? { transformOrigin: `${right ? 36 : 24}px 19px` } : undefined}
      transform={raised ? undefined : `rotate(${right ? 78 : -78} ${right ? 36 : 24} 19)`}
    >
      <rect
        x={right ? 35 : 8}
        y="17.2"
        width="17"
        height="3.6"
        rx="1.8"
        fill="var(--figure-kit)"
        {...LINE}
      />
      <circle cx={right ? 53 : 7} cy="19" r="2" fill="var(--figure-skin)" {...LINE} />
    </g>
  );
}

function Umpire({ signal }: { signal: Signal }) {
  return (
    <svg viewBox="0 0 60 48" width="70" height="56" className="overflow-visible">
      {/* Legs */}
      <rect x="25" y="33" width="4.4" height="13" rx="1.6" fill="var(--figure-helmet)" {...LINE} />
      <rect
        x="30.6"
        y="33"
        width="4.4"
        height="13"
        rx="1.6"
        fill="var(--figure-helmet)"
        {...LINE}
      />
      {/* Arms behind the coat */}
      <Arm side="left" raised={signal === 'wide'} />
      <Arm side="right" raised />
      {/* White umpire's coat */}
      <rect x="22.5" y="16" width="15" height="19" rx="3.5" fill="var(--figure-kit)" {...LINE} />
      <path d="M30 16.5 V34" stroke="var(--figure-line)" strokeWidth="0.6" />
      <circle cx="30" cy="22" r="0.6" fill="var(--figure-line)" />
      <circle cx="30" cy="27" r="0.6" fill="var(--figure-line)" />
      {/* Head and wide-brimmed hat */}
      <circle cx="30" cy="11" r="5" fill="var(--figure-skin)" {...LINE} />
      <circle cx="28.2" cy="11.6" r="0.6" fill="var(--figure-line)" />
      <circle cx="31.8" cy="11.6" r="0.6" fill="var(--figure-line)" />
      <path
        d="M28.4 13.8 H31.6"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
        strokeLinecap="round"
      />
      <ellipse cx="30" cy="8" rx="9" ry="1.8" fill="var(--figure-kit)" {...LINE} />
      <path d="M25.6 8 Q26 3 30 3 Q34 3 34.4 8 Z" fill="var(--figure-kit)" {...LINE} />
    </svg>
  );
}

export function UmpireSignal({ shown }: { shown: { seq: number; signal: Signal } | null }) {
  if (!shown) return null;
  return (
    <span
      key={`umpire-${shown.seq}`}
      aria-hidden="true"
      data-umpire-signal={shown.signal}
      className="pointer-events-none absolute bottom-full left-1/2 block -translate-x-1/2"
    >
      <span className="animate-umpire relative block">
        <Umpire signal={shown.signal} />
        <span
          className="type-small absolute bottom-8 left-full ml-0.5 whitespace-nowrap rounded-control px-1.5 font-bold"
          style={{ background: 'var(--figure-kit)', color: 'var(--figure-line)' }}
        >
          {shown.signal === 'wide' ? 'Wide' : 'No ball'}
        </span>
      </span>
    </span>
  );
}
