// The boundary rain's drops (DESIGN.md Motion), kept pure so they can be tested: where each small
// 4 or 6 tile starts, how big it is, when and how fast it falls, and its colour. Seeded by the
// ball's seq, so one ball always rains the same way.
export const RAIN_MS = 2600;
const DROPS = 24;
/** Token colours only: the two outcome colours, the accent and both teams. */
const FILLS = ['var(--four)', 'var(--six)', 'var(--accent)', 'var(--team-mum)', 'var(--team-kol)'];

/** Small seeded generator (mulberry32): the same seq always draws the same rain. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Drop {
  left: number;
  size: number;
  delay: number;
  duration: number;
  drift: number;
  spin: number;
  fill: string;
}

export function rainFor(seq: number): Drop[] {
  const rand = seeded(seq * 2654435761);
  return Array.from({ length: DROPS }, (_, i) => ({
    // Spread across the width in even lanes, jittered, so drops never bunch up.
    left: ((i + rand()) / DROPS) * 100,
    size: 22 + Math.round(rand() * 18),
    delay: Math.round(rand() * 450),
    duration: 1200 + Math.round(rand() * 500),
    drift: Math.round((rand() - 0.5) * 60),
    spin: Math.round((rand() - 0.5) * 70),
    fill: FILLS[Math.floor(rand() * FILLS.length)]!,
  }));
}
