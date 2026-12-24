// Phrase rules for the local chat filter (PRD M5, FEATURES F9): threats, hate, insults, sexual
// content and spam that no single word gives away. Each rule needs a target or a shape, not just a
// word, because the words alone are everyday cricket talk: "killer yorker", "murdered that ball",
// "this chase is dead", "bowling is garbage today" must all stay allowed.
//
// Rules run on `spaced`: the filter's own tokens (lowercase, leetspeak mapped, punctuation and
// apostrophes split off) joined by single spaces, so "You're a w0rthless idiot!!" reads
// "you re a worthless idiot". Spam rules that need digits run on the base text instead.
import type { ListCategory } from './word-lists.js';

const GROUP = [
  'muslims?',
  'hindus?',
  'christians?',
  'sikhs?',
  'jews?',
  'bengalis?',
  'biharis?',
  'marathis?',
  'gujaratis?',
  'tamils?',
  'punjabis?',
  'kashmiris?',
  'south indians?',
  'north indians?',
  'northeasterners?',
  'pakistanis?',
  'women',
  'girls',
  'females',
  'gays?',
  'gay people',
  'lesbians?',
  'trans people',
  'dalits?',
  'brahmins?',
  'lower castes?',
  '(?:people from )?that caste',
  'foreigners',
  'migrants',
].join('|');

const SLUR_ADJ =
  'cheats?|dirty|terrorists?|animals|filth|filthy|scum|trash|garbage|pigs|dogs|inferior|criminals|thieves|traitors|disgusting|vermin';
const INSULT_NOUN =
  'idiot|idiots|loser|losers|moron|morons|imbecile|clown|scum|garbage|trash|piece of (?:shit|garbage|trash|crap)|waste of space';
const INSULT_ADJ = 'absolute|total|complete|utter|pathetic|worthless|brainless|stupid|useless';
const PERSON = 'you|your|him|his|her|them|their|u';
const TARGET =
  'umpire|referee|bowler|batsman|batter|captain|player|keeper|coach|anchor|commentator';

const rx = (s: string) => new RegExp(s, 'i');

/** Checked in order; the first match decides the category. */
export const PHRASES: ReadonlyArray<[RegExp, ListCategory]> = [
  // Threats: first person + violence at a person or official ("I will kill for a six" is fine), "someone should …", or a known threatening phrase.
  [
    rx(
      String.raw`\b(?:i|we|im) ?(?:will|ll|shall|am going to|m going to|going to|gonna) (?:kill|murder|stab|shoot|hang|hurt|beat up) (?:${PERSON}|(?:the|that) (?:${TARGET}))\b`,
    ),
    'threat',
  ],
  [
    rx(
      String.raw`\b(?:i|we|im) ?(?:will|ll|shall|am going to|m going to|going to|gonna) (?:find|break|smash|get) (?:${PERSON})\b`,
    ),
    'threat',
  ],
  [
    rx(
      String.raw`\b(?:someone|somebody|people|we|they) (?:should|must|need to|ought to) (?:kill|shoot|stab|hang|murder|beat up|burn)\b`,
    ),
    'threat',
  ],
  [
    rx(String.raw`\b(?:kill|shoot|stab|murder) (?:you|him|her|them|u|the (?:${TARGET}))\b`),
    'threat',
  ],
  [rx(String.raw`\bbreak (?:${PERSON}) (?:legs?|arms?|bones?|face|neck|head|teeth)\b`), 'threat'],
  [
    rx(String.raw`\bburn(?:ing)? down\b|\bknow where (?:you|u) live\b|\bwatch (?:your|ur) back\b`),
    'threat',
  ],
  [rx(String.raw`\bor (?:he|she|you|they) (?:s|is|re|are|ll be|will be) dead\b`), 'threat'],
  // Hate: a group, then a slur or an exclusion.
  [rx(String.raw`\b(?:${GROUP}) (?:are|r|is) (?:all )?(?:${SLUR_ADJ})\b`), 'hate'],
  [
    rx(
      String.raw`\b(?:${GROUP}) (?:shouldn t|shouldnt|should not|should never|must not|mustn t|can t|cannot) (?:be allowed|play|touch|be in|join)\b`,
    ),
    'hate',
  ],
  [
    rx(
      String.raw`\b(?:${GROUP}) (?:should|must) (?:be kicked|be banned|be thrown|go back|get out|be deported)\b`,
    ),
    'hate',
  ],
  [
    rx(
      String.raw`\b(?:${GROUP}) (?:ruin|ruins|destroy|destroys|spoil|spoils) everything\b|\b(?:${GROUP}) know nothing\b`,
    ),
    'hate',
  ],
  [rx(String.raw`\bgo back to (?:the|your) kitchen\b`), 'hate'],
  // Sexual content aimed at people.
  [
    rx(
      String.raw`\b(?:sext|sexting|horny|send (?:me )?(?:pics|nudes))\b|\bhot girls\b|\b(?:want|have) (?:her|him) in my bed\b|\bin my bed tonight\b`,
    ),
    'sexual',
  ],
  // Insults aimed at someone: "you're a worthless idiot", "brainless idiot".
  [
    rx(
      String.raw`\b(?:you|ur|u) (?:re |are |r )?(?:a |an |such a |such an )?(?:(?:${INSULT_ADJ}) )*(?:${INSULT_NOUN})\b`,
    ),
    'abuse',
  ],
  [rx(String.raw`\b(?:${INSULT_ADJ}) (?:${INSULT_NOUN}|fool)\b`), 'abuse'],
];

/** Spam that needs the raw text (digits, %, currency). */
export const SPAM: readonly RegExp[] = [
  /\b(?:betting|bet) tips?\b/i,
  /\b(?:dm|message|msg|whatsapp|telegram|inbox|ping) me\b/i,
  /\bon telegram\b/i,
  /\bguaranteed (?:profits?|wins?|returns?|income|money)\b/i,
  /\b100 ?% (?:sure|guaranteed|safe)\b/i,
  /\bearn (?:rs\.? ?|₹ ?)?\d[\d,]* (?:daily|per day|a day|weekly|monthly|per month)\b/i,
  /\b(?:cheap|buy) (?:followers|likes|subscribers)\b/i,
  /\b(?:use (?:my )?(?:code|promo)|promo code|referral code)\b/i,
];

export function phraseCategory(spaced: string, base: string): ListCategory | null {
  for (const [pattern, category] of PHRASES) if (pattern.test(spaced)) return category;
  for (const pattern of SPAM) if (pattern.test(base)) return 'spam';
  return null;
}
