// Template commentary (AGENTS §5.1, PRD §11a): the line used whenever the model's line is missing,
// refused, late or fails the verifier. 49 variants keyed by event, chosen by the ball's seq so a
// replay shows the same line. Every variant uses only the ball's facts and passes the verifier.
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
    (f) => `Beaten! ${last(f.bowler)} gets it past the edge of ${last(f.batter)}.`,
    (f) => `Good length from ${last(f.bowler)}, ${last(f.batter)} leaves it alone.`,
  ],
  single: [
    (f) => `${last(f.batter)} works ${last(f.bowler)} away for a single.`,
    (f) => `Pushed into the gap by ${last(f.batter)}, and they take one.`,
    (f) => `${last(f.batter)} nudges it off the pads for a single.`,
    (f) => `Quick single. ${last(f.batter)} keeps the strike moving against ${last(f.bowler)}.`,
  ],
  two: [
    (f) => `${last(f.batter)} places it well and they come back for two.`,
    (f) => `Good running. ${last(f.batter)} turns it into two off ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} finds the gap and they hurry back for two.`,
  ],
  three: [
    (f) => `${last(f.batter)} times it into the deep and they run three.`,
    (f) => `Excellent running, three for ${last(f.batter)} off ${last(f.bowler)}.`,
  ],
  four: [
    (f) => `Four! ${last(f.batter)} threads it through the field off ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} finds the boundary. Four off ${last(f.bowler)}.`,
    (f) => `Crisp from ${last(f.batter)}, and that races away for four.`,
    (f) => `Four more for ${last(f.batter)}, ${f.score} now.`,
    (f) => `Lovely timing from ${last(f.batter)}, four runs off ${last(f.bowler)}.`,
  ],
  six: [
    (f) => `Six! ${last(f.batter)} clears the rope off ${last(f.bowler)}.`,
    (f) => `${last(f.batter)} launches ${last(f.bowler)} into the stands. Six.`,
    (f) => `Huge hit from ${last(f.batter)}, that is six.`,
    (f) => `Six more for ${last(f.batter)}, ${f.score} now.`,
    (f) => `Maximum! ${last(f.batter)} goes big against ${last(f.bowler)}.`,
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

export function commentaryTemplate(facts: BallFacts, seq: number): string {
  const lines = COMMENTARY_TEMPLATES[facts.event];
  return lines[Math.abs(seq) % lines.length]!(facts);
}
