// The grounding verifier (AGENTS §6): the single guarantee behind "the AI never invents a number".
// Pure and deterministic. Every number and every capitalised word in a model's output must be
// supported by the facts the model was given; anything else fails, and the caller uses a template
// built from the same facts.
//
// Numbers: numerals ("141/4" is 141 and 4; "16.3" may also be read as 16 and 3), ordinals ("3rd"),
// percentages, number words (one … twenty, the tens, "fifty", "century", "double" …). Decimals
// compare by value, so 9.5 ≡ 9.50, but 6.55 never matches a rounded 6.6.
// Names: each capitalised word must appear in a string of the facts (player and team names, the
// event), be on the small allow-list, or be a common word starting a sentence.

export type VerifyResult = { ok: true } | { ok: false; offending: string[] };

export interface VerifyOptions {
  /** Commentary: at most this many words. */
  maxWords?: number;
  /** Commentary: one line, no emoji. */
  singleLine?: boolean;
}

const UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];
const ORDINALS = [
  '',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
];
const NUMBER_WORDS: ReadonlyMap<string, number> = new Map([
  ...UNITS.map((w, i) => [w, i] as const),
  ...ORDINALS.map((w, i) => [w, i] as const).filter(([w]) => w),
  ['thirty', 30],
  ['forty', 40],
  ['fifty', 50],
  ['sixty', 60],
  ['seventy', 70],
  ['eighty', 80],
  ['ninety', 90],
  ['hundred', 100],
  ['century', 100],
  ['dozen', 12],
  ['double', 2],
  ['twice', 2],
  ['triple', 3],
  ['treble', 3],
  ['hat-trick', 3],
]);

/**
 * Words that may start a sentence without being a name: what commentary, answers and summaries
 * open with. Mid-sentence they must still be names from the facts.
 */
const SENTENCE_STARTERS: ReadonlySet<string> = new Set(
  `a an the and but or so then that this these those there here it its he his they their what
  which who how when where why no not yes just only still also again now well oh
  as at in on of off to for from with by into over through past after before up down out
  is was are were be been has had have does did will would can could should must may might
  dot single runs run wide wides bye byes leg extra extras boundary boundaries maximum
  four six fours sixes wicket wickets bowled caught lbw stumped gone out lost
  edged driven pulled cut swept flicked lofted slashed punched clipped nudged dabbed pushed
  blocked defended left beaten struck smashed hammered launched carved steered tucked
  big huge massive lovely superb brilliant classy crisp clean sweet good great fine neat nice
  tidy tight sharp quick fast full short wide straight back easy simple calm quiet
  excellent beautiful glorious majestic powerful sensational stunning terrific magnificent
  another more much too very top first second third last final next innings partnership total
  chasing chase needing needed target required score scoring rate pressure tension
  no-ball called hit pushed works played taken
  that's it's he's there's what's nothing everything`.split(/\s+/),
);

/** Capitalised words fine anywhere (AGENTS §6). */
const ALLOWED_WORDS: ReadonlySet<string> = new Set(['As', 'Over', 'Overs', 'Krikbuzz', 'LBW']);

/** Canonical decimal text: 9.50 → "9.5", 9.0 → "9", 007 → "7". */
const canon = (n: number) => String(Number(n.toFixed(6)));

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (typeof value === 'number' && Number.isFinite(value)) out.push(String(value));
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) strings(v, out);
  return out;
}

const NUMERAL = /\d+(?:\.\d+)?/g;

/** Every number the facts support, canonicalised; decimals also contribute their two parts. */
function allowedNumbers(facts: unknown): Set<string> {
  const out = new Set<string>();
  for (const s of strings(facts)) {
    for (const m of s.matchAll(NUMERAL)) {
      out.add(canon(Number(m[0])));
      const [whole, frac] = m[0].split('.');
      if (frac !== undefined) {
        out.add(canon(Number(whole)));
        out.add(canon(Number(frac)));
      }
    }
    // A fact written as a word ("four", an outcome) supports the same number written either way.
    for (const m of s.matchAll(/[\p{L}-]+/gu)) {
      const value = NUMBER_WORDS.get(m[0].toLowerCase());
      if (value !== undefined) out.add(canon(value));
    }
  }
  return out;
}

/** Every word in the facts' strings, lowercased: names, teams, event words. */
function allowedWords(facts: unknown): Set<string> {
  const out = new Set<string>();
  for (const s of strings(facts)) {
    for (const w of s.toLowerCase().split(/[^\p{L}'’-]+/u)) if (w) out.add(w);
  }
  return out;
}

/** Numbers claimed by the output, as written (for the report) with their value. */
function claimedNumbers(text: string): Array<{ token: string; value: number }> {
  const out: Array<{ token: string; value: number }> = [];
  // Numerals, including ordinal suffixes and percentages ("3rd", "50%").
  for (const m of text.matchAll(/\d+(?:\.\d+)?(?:st|nd|rd|th|%)?/gi)) {
    out.push({ token: m[0], value: Number(m[0].replace(/(st|nd|rd|th|%)$/i, '')) });
  }
  for (const m of text.matchAll(/[\p{L}-]+/gu)) {
    const value = NUMBER_WORDS.get(m[0].toLowerCase());
    if (value !== undefined) out.push({ token: m[0], value });
  }
  return out;
}

const EMOJI = /\p{Extended_Pictographic}/u;

export function verify(output: string, facts: unknown, options: VerifyOptions = {}): VerifyResult {
  const offending: string[] = [];
  const numbers = allowedNumbers(facts);
  const words = allowedWords(facts);

  for (const { token, value } of claimedNumbers(output)) {
    if (!numbers.has(canon(value))) offending.push(token);
  }

  // Capitalised words, each judged on its own; position tells whether it starts a sentence.
  const re = /[\p{L}][\p{L}'’-]*/gu;
  for (const m of output.matchAll(re)) {
    const word = m[0];
    if (!/^\p{Lu}/u.test(word)) continue;
    const lower = word.toLowerCase().replace(/['’]s$/, ''); // Rao's → rao
    if (NUMBER_WORDS.has(lower)) continue; // judged as a number above
    if (ALLOWED_WORDS.has(word) || words.has(lower)) continue;
    const before = output.slice(0, m.index).trimEnd();
    const startsSentence = before === '' || /[.!?:;—–-]$/.test(before);
    if (startsSentence && SENTENCE_STARTERS.has(lower)) continue;
    offending.push(word);
  }

  if (options.maxWords !== undefined) {
    const count = output.trim().split(/\s+/).filter(Boolean).length;
    if (count > options.maxWords) offending.push(`(${count} words)`);
  }
  if (options.singleLine) {
    if (/[\r\n]/.test(output)) offending.push('(newline)');
    if (EMOJI.test(output)) offending.push('(emoji)');
  }

  return offending.length ? { ok: false, offending: [...new Set(offending)] } : { ok: true };
}
