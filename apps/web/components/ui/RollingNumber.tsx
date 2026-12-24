'use client';
// A number whose changed digits roll up into place (DESIGN.md Motion, "Runs scored"): each digit
// that differs from the last value enters from below its own clipped slot. Digits are matched
// from the right, so 99 → 100 rolls every place. Nothing moves on first paint, and the global
// reduced-motion rule turns the roll into an instant swap. Use inside an element whose accessible
// name already says the number; the slots are presentational.
import { useEffect, useRef } from 'react';

export function RollingNumber({ value }: { value: string | number }) {
  const text = String(value);
  const previous = useRef<string | null>(null);
  const before = previous.current;
  useEffect(() => {
    previous.current = text;
  }, [text]);

  const chars = [...text];
  return (
    <span className="inline-flex" data-rolling={text}>
      {chars.map((ch, i) => {
        const fromRight = chars.length - 1 - i;
        const old = before === null ? ch : before[before.length - 1 - fromRight];
        const changed = before !== null && old !== ch && /\d/.test(ch);
        return (
          <span key={`${fromRight}-${ch}`} className="inline-block overflow-hidden">
            <span className={`inline-block ${changed ? 'animate-roll-in' : ''}`}>{ch}</span>
          </span>
        );
      })}
    </span>
  );
}
