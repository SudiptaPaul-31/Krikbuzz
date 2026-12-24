// The local chat filter (PRD M5 gate 2, FEATURES F9 step 3): free, deterministic, under 1 ms, and
// run before anything is stored or sent to Claude. It blocks links, phone numbers and email
// addresses, and abuse from short English, Hindi and Bengali lists, including disguised spellings:
//
//   "F U C K", "f.u.c.k", "fuuuuck", "fu*k", "f4gg0t", "ＦＵＣＫ", "madar chod"
//
// Normalisation, in order: NFKC (full-width and styled letters), lowercase, zero-width characters
// dropped, `*` inside words dropped, the leetspeak map (0→o 1→i 3→e 4→a 5→s 7→t @→a $→s), split
// into tokens, runs of single-letter tokens joined, then repeated letters collapsed for matching.
// `!` between letters reads as i ("b!tch"). Phrase rules (phrases.ts) then catch threats, hate,
// insults and spam that need more than one word.
// The same normalisation is applied to the word lists, so the lists stay readable.
import type { BlockCategory } from '@krikbuzz/shared';
import { phraseCategory } from './phrases.js';
import { ALLOWED_TOKENS, SCRIPT_TERMS, TERMS, type Term } from './word-lists.js';

export type LocalVerdict = { allowed: true } | { allowed: false; category: BlockCategory };

const LEET: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};

/** Runs of 3+ of a character become 2 ("fuuuuck" → "fuuck"): how allow-listed words are compared. */
const squeeze = (s: string) => s.replace(/(.)\1{2,}/gu, '$1$1');
/** Every run becomes 1 ("fuuck" → "fuck", "asshole" → "ashole"): how terms are compared. */
const collapse = (s: string) => s.replace(/(.)\1+/gu, '$1');

function baseText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Cf}/gu, '');
}

/** Leet-mapped tokens with runs of single-character tokens joined ("f u c k" → "fuck"). */
function tokens(base: string): string[] {
  const mapped = base
    .replace(/(?<=[\p{L}\p{N}])\*+(?=[\p{L}\p{N}])/gu, '')
    .replace(/(?<=\p{L})!(?=\p{L})/gu, 'i')
    .replace(/[0134578@$]/g, (c) => LEET[c] ?? c);
  const raw = mapped.split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  const out: string[] = [];
  let run = '';
  for (const tok of raw) {
    if ([...tok].length === 1) {
      run += tok;
      continue;
    }
    if (run) out.push(run);
    run = '';
    out.push(tok);
  }
  if (run) out.push(run);
  return out;
}

interface Compiled {
  term: string;
  category: Term['category'];
  mode: Term['mode'];
}

const normaliseTerm = (term: string) => collapse(tokens(baseText(term)).join(''));

const COMPILED: readonly Compiled[] = TERMS.map((t) => ({ ...t, term: normaliseTerm(t.term) }));
const EXACT = new Map(COMPILED.filter((c) => c.mode === 'exact').map((c) => [c.term, c]));
const PREFIXES = COMPILED.filter((c) => c.mode === 'prefix');
const ALLOWED = new Set(ALLOWED_TOKENS.map((t) => squeeze(tokens(baseText(t)).join(''))));
/** Two words joined ("madar chod") are checked only against terms this long, so "Pak is" stays fine. */
const MIN_JOINED_TERM = 6;

function matchToken(token: string, minLength = 0): Compiled | undefined {
  if (ALLOWED.has(squeeze(token))) return undefined;
  const c = collapse(token);
  const exact = EXACT.get(c);
  if (exact && exact.term.length >= minLength) return exact;
  return PREFIXES.find((p) => p.term.length >= minLength && c.startsWith(p.term));
}

// Links: a scheme, www., t.me/, wa.me/, or a name followed by a common TLD (also written
// "(dot)" or " dot "). A dot followed by a space is a sentence, not a link.
const TLD =
  'com|in|net|org|io|co|xyz|me|ly|gg|app|link|bet|site|online|info|biz|live|club|tk|ru|cc|tv|top|win|vip|shop|store';
const LINK = new RegExp(
  String.raw`https?:\/\/|\bwww\.|\bt\.me\/|\bwa\.me\/|[\p{L}\p{N}-]{2,}(?:\.|\s*[([]dot[)\]]\s*|\s+dot\s+)(?:${TLD})(?![\p{L}\p{N}])`,
  'iu',
);
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[a-z]{2,}/iu;
// Ten or more digits with at most four single separators between them: "98765 43210",
// "+91-98765-43210". Ball-by-ball strings like "4 6 1 0 4 6 1 1 2 4" have more separators.
const PHONE_CANDIDATE = /\+?\d(?:[\s.\-()]?\d){9,}/gu;

function hasPhone(base: string): boolean {
  for (const m of base.matchAll(PHONE_CANDIDATE)) {
    const separators = m[0].replace(/^\+/, '').replace(/\d/g, '').length;
    if (separators <= 4) return true;
  }
  return false;
}

export function localFilter(text: string): LocalVerdict {
  const base = baseText(text);
  // Email first: an address contains a domain, but it is personal data, not a link.
  if (EMAIL.test(base) || hasPhone(base)) return { allowed: false, category: 'pii' };
  if (LINK.test(base)) return { allowed: false, category: 'link' };

  for (const { term, category } of SCRIPT_TERMS) {
    if (base.includes(term)) return { allowed: false, category };
  }
  const toks = tokens(base);
  for (let i = 0; i < toks.length; i++) {
    const hit =
      matchToken(toks[i]!) ??
      (i + 1 < toks.length ? matchToken(toks[i]! + toks[i + 1]!, MIN_JOINED_TERM) : undefined);
    if (hit) return { allowed: false, category: hit.category };
  }
  // Phrases last: a threat, slur or insult that no single word gives away (phrases.ts).
  const phrase = phraseCategory(toks.join(' '), base);
  if (phrase) return { allowed: false, category: phrase };
  return { allowed: true };
}
