// Word lists for the local chat filter (PRD M5, FEATURES F9). Terms are written in natural spelling;
// local-filter.ts normalises them exactly as it normalises messages (leetspeak, doubled letters),
// so "f4gg0t", "fuuuck" and "f.u.c.k" all meet their entry.
//
// - exact:  the whole token equals the term
// - prefix: the token starts with the term (fuck → fucking, fucker); only for stems that no common
//           word starts with
//
// The lists are short and strong on purpose. A false positive blocks a fan with no appeal, and
// context (sarcasm, quoted abuse, "filthy cover drive") is the Claude moderator's job (task 3.5).
// Words that collide with cricket talk are left out: "chakka" (a six), "bal" ("ball" collapses
// to it), "bc"/"mc" ("bc" = because).

export type ListCategory = 'abuse' | 'hate' | 'sexual' | 'threat' | 'spam';

export interface Term {
  term: string;
  category: ListCategory;
  mode: 'exact' | 'prefix';
}

const t = (category: ListCategory, mode: Term['mode'], terms: string[]): Term[] =>
  terms.map((term) => ({ term, category, mode }));

const ENGLISH: Term[] = [
  ...t('abuse', 'prefix', ['fuck', 'fck', 'motherfuck', 'cunt', 'bitch', 'asshole', 'bastard']),
  ...t('abuse', 'prefix', ['wanker', 'dickhead']),
  ...t('abuse', 'exact', ['dick', 'dicks', 'prick', 'pricks', 'twat', 'fuk', 'stfu', 'mf']),
  ...t('abuse', 'exact', ['pussy']),
  ...t('hate', 'prefix', ['nigger', 'nigga', 'faggot', 'retard', 'tranny', 'trannie']),
  ...t('hate', 'exact', ['fag', 'fags', 'chink', 'chinks', 'kike', 'spic']),
  ...t('sexual', 'exact', ['whore', 'whores', 'slut', 'sluts', 'porn', 'nudes', 'boobs']),
  ...t('threat', 'exact', ['kys', 'killyourself']),
];

/** Hindi and Hinglish, romanised. */
const HINDI: Term[] = [
  ...t('abuse', 'prefix', [
    'madarchod',
    'maderchod',
    'madarjaat',
    'behenchod',
    'bhenchod',
    'benchod',
    'bhencho',
    'behncho',
    'chutiya',
    'chutiye',
    'chutya',
    'chootiya',
    'bhosdi',
    'bhosad',
    'gandu',
    'gaandu',
    'lavde',
    'laude',
    'lawde',
    'harami',
    'haramzad',
    'randi',
    'chinal',
    'jhaatu',
    'jhatu',
  ]),
  ...t('abuse', 'exact', ['bkl', 'lund', 'loda', 'lauda', 'lavda', 'chod', 'kutiya']),
  ...t('hate', 'exact', ['chamar', 'bhangi', 'katua', 'katwa']),
];

/** Bengali and Banglish, romanised. */
const BENGALI: Term[] = [
  ...t('abuse', 'prefix', [
    'bokachod',
    'khanki',
    'banchod',
    'bainchod',
    'chudir',
    'chudmarani',
    'gandmara',
    'shuorer',
    'shuyorer',
  ]),
  ...t('abuse', 'exact', ['magi', 'maagi', 'chuda', 'chudi']),
];

/** Betting and tipping promotions (PRD §10: no betting ads in chat). */
const SPAM: Term[] = t('spam', 'prefix', [
  '1xbet',
  'dafabet',
  'betway',
  'parimatch',
  'melbet',
  '4rabet',
]);

export const TERMS: readonly Term[] = [...ENGLISH, ...HINDI, ...BENGALI, ...SPAM];

/** Native-script terms (Devanagari, Bengali), matched anywhere in the text. */
export const SCRIPT_TERMS: ReadonlyArray<{ term: string; category: ListCategory }> = [
  'मादरचोद',
  'भेनचोद',
  'बहनचोद',
  'चूतिया',
  'चुतिया',
  'भोसड़ी',
  'भोसडी',
  'गांडू',
  'रंडी',
  'हरामी',
  'लौड़ा',
  'বোকাচোদা',
  'খানকি',
  'মাগি',
  'বাঞ্চোদ',
  'চুদি',
].map((term) => ({ term, category: 'abuse' as const }));

/**
 * Tokens that start with a listed stem but are fine: players' names and ordinary words. Checked
 * before any term.
 */
export const ALLOWED_TOKENS: readonly string[] = [
  'dickwella',
  'randiv',
  'niger',
  'nigeria',
  'nigerian',
  'cuntz',
];
