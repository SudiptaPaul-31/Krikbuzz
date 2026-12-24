// Template commentary (AGENTS §5.1, PRD §11a): the line used whenever the model's line is missing,
// refused, late or fails the verifier. Variants are keyed by event and chosen from the ball's
// place in the match, so a replay shows the same line and no line repeats within an over (each
// common event has at least 6). Every variant uses only the ball's facts and passes the verifier.
import type { BallFacts, CommentaryEvent } from '../facts.js';

type Line = (f: BallFacts) => string;

/** Surnames read like commentary: "Arjun Rao" → "Rao". */
const last = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;
const out = (f: BallFacts) => last(f.wicket?.playerOut ?? f.batter);
const by = (f: BallFacts) => (f.wicket?.fielder ? ` by ${last(f.wicket.fielder)}` : '');

export const COMMENTARY_TEMPLATES: Readonly<Record<CommentaryEvent, readonly Line[]>> = {
  dot: [
    (f) => `${last(f.bowler)} to ${last(f.batter)}, no run.`,
    (f) => `Dot ball. ${last(f.batter)} defends it back to ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} blocks, and ${last(f.bowler)} keeps it tight.`,
    (f) => `Beaten. ${last(f.bowler)} gets it past the edge of ${last(f.batter)}.`,
    (f) => `Good length from ${last(f.bowler)}, ${last(f.batter)} leaves it alone.`,
    (f) => `Tight from ${last(f.bowler)}, ${last(f.batter)} can't get it away.`,
    (f) => `${last(f.batter)} plays and misses at ${last(f.bowler)}.`,
    (f) => `Full and straight from ${last(f.bowler)}, ${last(f.batter)} digs it out.`,
  ],
  single: [
    (f) => `${last(f.batter)} works ${last(f.bowler)} away for a single.`,
    (f) => `Pushed into the gap by ${last(f.batter)}, and they take one.`,
    (f) => `${last(f.batter)} nudges it off the pads for a single.`,
    (f) => `Quick single. ${last(f.batter)} keeps the strike moving against ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} drops it short and scampers through for a single.`,
    (f) => `Tucked away by ${last(f.batter)}, a single to keep things ticking.`,
    (f) => `${last(f.batter)} dabs ${last(f.bowler)} down to third man for a single.`,
    (f) => `Easy single for ${last(f.batter)}, ${last(f.bowler)} keeps it on a good length.`,
  ],
  two: [
    (f) => `${last(f.batter)} places it well and they come back for two.`,
    (f) => `Good running. ${last(f.batter)} turns it into two off ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} finds the gap and they hurry back for two.`,
    (f) => `Driven into the gap by ${last(f.batter)}, and they come back for two.`,
    (f) => `${last(f.batter)} works ${last(f.bowler)} into the leg side and they run two.`,
    (f) => `Sharp running. ${last(f.batter)} pushes ${last(f.bowler)} wide and they get two.`,
  ],
  three: [
    (f) => `${last(f.batter)} times it into the deep and they run three.`,
    (f) => `Excellent running, three for ${last(f.batter)} off ${last(f.bowler)}.`,
    (f) => `Superb running between the wickets, three for ${last(f.batter)}.`,
  ],
  four: [
    (f) => `Four! ${last(f.batter)} threads it through the field off ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} finds the boundary. Four off ${last(f.bowler)}.`,
    (f) => `Crisp from ${last(f.batter)}, and that races away for four.`,
    (f) => `Four more for ${last(f.batter)}, ${f.score} now.`,
    (f) => `Lovely timing from ${last(f.batter)}, four runs off ${last(f.bowler)}.`,
    (f) => `Superb shot from ${last(f.batter)}, four through the covers.`,
    (f) => `Glorious from ${last(f.batter)}! ${last(f.bowler)} goes for four.`,
  ],
  six: [
    (f) => `Six! ${last(f.batter)} clears the rope off ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} launches ${last(f.bowler)} into the stands. Six.`,
    (f) => `Huge hit from ${last(f.batter)}, that is six.`,
    (f) => `Six more for ${last(f.batter)}, ${f.score} now.`,
    (f) => `Maximum! ${last(f.batter)} goes big against ${last(f.bowler)}.`,
    (f) => `Massive from ${last(f.batter)}, ${last(f.bowler)} disappears for six.`,
    (f) => `Clean strike from ${last(f.batter)}, that sails over long-on for six.`,
  ],
  runs: [
    (f) => `${last(f.batter)} picks up ${f.runsBat} runs off ${last(f.bowler)}.`,
    (f) => `${f.runsBat} runs to ${last(f.batter)}, ${f.score} now.`,
  ],
  wide: [
    (f) => `Wide from ${last(f.bowler)}, drifting away from ${last(f.batter)}.`,
    (f) => `${last(f.bowler)} strays too far, and it is called wide.`,
    (f) => `Extra for the batting side, a wide from ${last(f.bowler)}.`,
  ],
  no_ball: [
    (f) => `No-ball from ${last(f.bowler)}, an extra delivery to come.`,
    (f) => `${last(f.bowler)} oversteps. No-ball.`,
    (f) => `Called no-ball, ${last(f.bowler)} gives one away to ${last(f.batter)}.`,
  ],
  bye: [
    (f) => `Byes. It beats ${last(f.batter)} and the keeper as well.`,
    (f) => `${last(f.bowler)} beats everyone, and they scamper through for byes.`,
  ],
  leg_bye: [
    (f) => `Off the pad of ${last(f.batter)}, and they take leg byes.`,
    (f) => `Leg byes, ${last(f.batter)} misses the flick and they run.`,
  ],
  'wicket:bowled': [
    (f) => `Bowled! ${last(f.bowler)} knocks back the stumps of ${out(f)}. ${f.score}.`,
    (f) => `${out(f)} is bowled by ${last(f.bowler)}, ${f.score} now.`,
    (f) => `Gone! ${last(f.bowler)} beats ${out(f)} and hits the stumps.`,
  ],
  'wicket:caught': [
    (f) => `${out(f)} is caught${by(f)} off ${last(f.bowler)}. ${f.score}.`,
    (f) => `Caught! ${last(f.bowler)} gets ${out(f)}${by(f)}.`,
    (f) => `Gone! ${out(f)} picks out the fielder off ${last(f.bowler)}, ${f.score} now.`,
  ],
  'wicket:lbw': [
    (f) => `LBW! ${last(f.bowler)} traps ${out(f)} in front. ${f.score}.`,
    (f) => `${out(f)} is out LBW to ${last(f.bowler)}, ${f.score} now.`,
  ],
  'wicket:run_out': [
    (f) => `Run out! ${out(f)} is short of the crease${by(f)}. ${f.score}.`,
    (f) => `${out(f)} is run out${by(f)}, ${f.score} now.`,
  ],
  'wicket:stumped': [
    (f) => `Stumped! ${out(f)} is out of the crease${by(f)} off ${last(f.bowler)}.`,
    (f) => `${out(f)} is stumped${by(f)}, ${last(f.bowler)} gets the wicket. ${f.score}.`,
  ],
  'wicket:hit_wicket': [
    (f) => `Hit wicket! ${out(f)} dislodges the bails off ${last(f.bowler)}. ${f.score}.`,
  ],
};

/**
 * "16.3" → over 16, ball 3: the balls of one over get consecutive variants, and each over starts
 * further along, so two singles in an over never read the same. A wide or no-ball keeps its
 * display ("16.3" again), so its seq separates repeats.
 */
export function commentaryTemplate(facts: BallFacts, seq: number): string {
  const lines = COMMENTARY_TEMPLATES[facts.event];
  const [over = 0, ball = 0] = facts.display.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const repeatable = facts.event === 'wide' || facts.event === 'no_ball';
  const index = over * 7 + ball + (repeatable ? Math.abs(seq) : 0);
  return lines[index % lines.length]!(facts);
}
