'use client';
// The wicket walk (DESIGN.md Motion): when a wicket falls live, the out batter walks once along
// the over track, head down and crying, dragging the bat. Out for 0, a duck in batting kit
// waddles the track instead. About 3 s, transform and opacity only, never in the way of a tap,
// hidden from screen readers (the feed announces the wicket) and not shown under reduced motion.
import type { CSSProperties } from 'react';
import { WALK_MS } from '@/lib/wicket-walk';

/** A sad batter: helmet, a face with a down-turned mouth and tears, white kit, bat dragging. */
function SadBatter() {
  return (
    <svg viewBox="0 0 32 40" width="40" height="50" className="overflow-visible">
      {/* Bat, dragged behind */}
      <rect
        x="2"
        y="24"
        width="3.4"
        height="14"
        rx="1.2"
        transform="rotate(-28 4 24)"
        fill="var(--figure-bat)"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
      />
      {/* Legs and pads, swinging */}
      <g className="walk-leg-a">
        <rect
          x="11"
          y="27"
          width="4.4"
          height="11"
          rx="2"
          fill="var(--figure-kit)"
          stroke="var(--figure-line)"
          strokeWidth="0.8"
        />
      </g>
      <g className="walk-leg-b">
        <rect
          x="17"
          y="27"
          width="4.4"
          height="11"
          rx="2"
          fill="var(--figure-kit)"
          stroke="var(--figure-line)"
          strokeWidth="0.8"
        />
      </g>
      {/* Body */}
      <rect
        x="9.5"
        y="16"
        width="13.5"
        height="13"
        rx="4"
        fill="var(--figure-kit)"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
      />
      {/* Arm reaching back to the bat */}
      <path
        d="M10.5 19 L5.5 25"
        stroke="var(--figure-kit)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Head, bowed */}
      <g transform="rotate(10 16 10)">
        <circle
          cx="16"
          cy="10"
          r="6.8"
          fill="var(--figure-skin)"
          stroke="var(--figure-line)"
          strokeWidth="0.8"
        />
        <path
          d="M8.8 9.4 A7.2 7.2 0 0 1 23.2 9.4 L23.6 7.2 A7.6 7.6 0 0 0 8.4 7.2 Z"
          fill="var(--figure-helmet)"
        />
        <path d="M8.6 9.2 H23.4" stroke="var(--figure-helmet)" strokeWidth="1.6" />
        {/* Sad eyes and mouth */}
        <path
          d="M11.8 10.6 l2.4 -1 M20.2 10.6 l-2.4 -1"
          stroke="var(--figure-line)"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
        <circle cx="13.2" cy="11.9" r="0.75" fill="var(--figure-line)" />
        <circle cx="18.8" cy="11.9" r="0.75" fill="var(--figure-line)" />
        <path
          d="M13.4 15.2 Q16 13.2 18.6 15.2"
          fill="none"
          stroke="var(--figure-line)"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
        {/* Tears */}
        <ellipse
          className="walk-tear"
          cx="13.2"
          cy="13.6"
          rx="0.9"
          ry="1.4"
          fill="var(--figure-tear)"
        />
        <ellipse
          className="walk-tear walk-tear-late"
          cx="18.8"
          cy="13.4"
          rx="0.9"
          ry="1.4"
          fill="var(--figure-tear)"
        />
      </g>
    </svg>
  );
}

/** A duck in batting kit: helmet, pads on its feet, a bat under its wing, and a tear. */
function Duck() {
  return (
    <svg viewBox="0 0 40 40" width="48" height="48" className="overflow-visible">
      {/* Feet with pads */}
      <g className="walk-leg-a">
        <rect
          x="13"
          y="29"
          width="4.2"
          height="8"
          rx="1.8"
          fill="var(--figure-kit)"
          stroke="var(--figure-line)"
          strokeWidth="0.8"
        />
        <path
          d="M12 37.5 h6.5"
          stroke="var(--figure-beak)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </g>
      <g className="walk-leg-b">
        <rect
          x="20"
          y="29"
          width="4.2"
          height="8"
          rx="1.8"
          fill="var(--figure-kit)"
          stroke="var(--figure-line)"
          strokeWidth="0.8"
        />
        <path
          d="M19 37.5 h6.5"
          stroke="var(--figure-beak)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </g>
      {/* Body and tail */}
      <path
        d="M6 22 Q4 16 9 17 Q12 14 20 15 Q31 15 31 23 Q31 31 19 31 Q8 31 6 22 Z"
        fill="var(--figure-duck)"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
      />
      {/* Bat under the wing */}
      <rect
        x="20"
        y="17"
        width="3.2"
        height="15"
        rx="1.2"
        transform="rotate(35 21.6 24)"
        fill="var(--figure-bat)"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
      />
      <path
        d="M14 21 Q20 19 24 24 Q18 27 14 21 Z"
        fill="var(--figure-duck)"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
      />
      {/* Head, helmet, beak */}
      <circle
        cx="28"
        cy="11"
        r="6.5"
        fill="var(--figure-duck)"
        stroke="var(--figure-line)"
        strokeWidth="0.8"
      />
      <path
        d="M21.4 10.4 A6.8 6.8 0 0 1 34.6 10.4 L35 8.2 A7.2 7.2 0 0 0 21 8.2 Z"
        fill="var(--figure-helmet)"
      />
      <path
        d="M33.5 12.6 Q39.5 12.4 39 14.6 Q36 15.6 33.2 14.6 Z"
        fill="var(--figure-beak)"
        stroke="var(--figure-line)"
        strokeWidth="0.7"
      />
      <path
        d="M28.4 11.2 l2.6 -1"
        stroke="var(--figure-line)"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <circle cx="29.8" cy="12.6" r="0.8" fill="var(--figure-line)" />
      <ellipse
        className="walk-tear"
        cx="29.2"
        cy="14.4"
        rx="0.9"
        ry="1.4"
        fill="var(--figure-tear)"
      />
    </svg>
  );
}

export function WicketWalk({ walk }: { walk: { seq: number; duck: boolean } | null }) {
  if (!walk) return null;
  return (
    <span
      key={`walk-${walk.seq}`}
      aria-hidden="true"
      data-wicket-walk={walk.duck ? 'duck' : 'batter'}
      className="walk-lane pointer-events-none absolute inset-x-0 bottom-full block h-12"
    >
      <span
        className={`animate-walk absolute bottom-0 left-0 block ${walk.duck ? 'walk-waddle' : 'walk-trudge'}`}
        style={{ animationDuration: `${WALK_MS}ms` } as CSSProperties}
      >
        {walk.duck ? <Duck /> : <SadBatter />}
      </span>
    </span>
  );
}
