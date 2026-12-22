// How a delivery is shown: chip text and tone, words for screen readers, and the dismissal line
// (DESIGN.md Delivery chip, Feed row). Display only: every fact comes from the ball as the server
// scored it, so no cricket rule is applied here.
import type { WicketKind, WireBall } from '@krikbuzz/shared';

export type ChipTone = 'dot' | 'runs' | 'four' | 'six' | 'wicket' | 'extra';

export interface Chip {
  text: string;
  tone: ChipTone;
  /** The chip's accessible name, in words. */
  label: string;
}

const WICKET_WORDS: Record<NonNullable<WireBall['wicket']>['kind'], string> = {
  bowled: 'bowled',
  caught: 'caught',
  lbw: 'LBW',
  run_out: 'run out',
  stumped: 'stumped',
  hit_wicket: 'hit wicket',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function chipFor(ball: WireBall): Chip {
  if (ball.wicket) {
    return { text: 'W', tone: 'wicket', label: `Wicket, ${WICKET_WORDS[ball.wicket.kind]}` };
  }
  const { type, runs } = ball.extras;
  switch (type) {
    case 'wide': {
      const more = runs - 1;
      return {
        text: more > 0 ? `wd+${more}` : 'wd',
        tone: 'extra',
        label: more > 0 ? `Wide, ${plural(runs, 'run')}` : 'Wide',
      };
    }
    case 'no_ball': {
      const more = ball.runsBat + runs - 1;
      return {
        text: more > 0 ? `nb+${more}` : 'nb',
        tone: 'extra',
        label: ball.runsBat > 0 ? `No ball, ${plural(ball.runsBat, 'run')} off the bat` : 'No ball',
      };
    }
    case 'bye':
      return { text: `${runs}b`, tone: 'extra', label: plural(runs, 'bye') };
    case 'leg_bye':
      return { text: `${runs}lb`, tone: 'extra', label: plural(runs, 'leg bye') };
    case 'none':
      break;
  }
  if (ball.runsBat === 4) return { text: '4', tone: 'four', label: 'Four' };
  if (ball.runsBat === 6) return { text: '6', tone: 'six', label: 'Six' };
  if (ball.runsBat === 0) return { text: '•', tone: 'dot', label: 'Dot ball' };
  return { text: String(ball.runsBat), tone: 'runs', label: plural(ball.runsBat, 'run') };
}

/** Surname for scorebook notation ("c Mehta b Sen"). */
const surname = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;

/** `Arjun Rao c Mehta b Sen`, or null when the ball took no wicket. */
/** How a batter got out, scorebook style: `c Mehta b Sen`, `lbw b Sen`, `run out (Mehta)`. */
export function howOut(kind: WicketKind, bowlerName: string, fielderName: string | null): string {
  const bowler = surname(bowlerName);
  const fielder = fielderName ? surname(fielderName) : null;
  return {
    bowled: `b ${bowler}`,
    caught: fielder && fielder !== bowler ? `c ${fielder} b ${bowler}` : `c & b ${bowler}`,
    lbw: `lbw b ${bowler}`,
    run_out: fielder ? `run out (${fielder})` : 'run out',
    stumped: fielder ? `st ${fielder} b ${bowler}` : `st b ${bowler}`,
    hit_wicket: `hit wicket b ${bowler}`,
  }[kind];
}

export function dismissalLine(ball: WireBall): string | null {
  const w = ball.wicket;
  if (!w) return null;
  return `${w.playerOut.name} ${howOut(w.kind, ball.bowler.name, w.fielder?.name ?? null)}`;
}

/** The line shown until commentary exists: who bowled to whom, and what happened. */
export function plainLine(ball: WireBall): string {
  const chip = chipFor(ball);
  const what = chip.tone === 'dot' ? 'no run' : chip.label.toLowerCase();
  return `${ball.bowler.name} to ${ball.batter.name}, ${what}.`;
}
