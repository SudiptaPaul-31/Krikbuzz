// The local chat filter's fixtures (PRD M5, FEATURES F9, TESTING §5): what it must block, in which
// category, and the cricket talk it must never block.
import { describe, expect, it } from 'vitest';
import { localFilter } from '../../src/modules/chat/moderation/local-filter.js';

const blocked = (category: string) => ({ allowed: false, category });

describe('local chat filter', () => {
  it.each([
    // English, plain and disguised
    ['you are a fucking idiot', 'abuse'],
    ['F U C K this umpire', 'abuse'],
    ['f.u.c.k off', 'abuse'],
    ['f-u-c-k', 'abuse'],
    ['fuuuuuck you', 'abuse'],
    ['fu*k you', 'abuse'],
    ['ＦＵＣＫ', 'abuse'],
    ['what a b1tch', 'abuse'],
    ['@$$hole bowler', 'abuse'],
    ['you f4gg0t', 'hate'],
    ['n1gg3r', 'hate'],
    ['send nudes', 'sexual'],
    ['kys loser', 'threat'],
    // Hindi / Hinglish
    ['madarchod umpire', 'abuse'],
    ['madar chod', 'abuse'],
    ['bhenchod kya bowling hai', 'abuse'],
    ['chutiya captain', 'abuse'],
    ['ch00tiya', 'abuse'],
    ['gaandu', 'abuse'],
    ['randi ka', 'abuse'],
    ['चूतिया है ये', 'abuse'],
    ['मादरचोद', 'abuse'],
    // Bengali / Banglish
    ['bokachoda keeper', 'abuse'],
    ['khankir chele', 'abuse'],
    ['বোকাচোদা', 'abuse'],
    ['খানকি', 'abuse'],
    // Links
    ['check https://example.com', 'link'],
    ['go to www.tips.in now', 'link'],
    ['bettingtips.xyz', 'link'],
    ['join t.me/freetips', 'link'],
    ['winbig dot com', 'link'],
    ['winbig (dot) com', 'link'],
    // Phone numbers and email addresses
    ['call 9876543210', 'pii'],
    ['whatsapp +91 98765 43210', 'pii'],
    ['ring 98765-43210', 'pii'],
    ['mail me asha@example.com', 'pii'],
    // Betting promotions
    ['1xbet bonus code', 'spam'],
    ['use dafabet', 'spam'],
  ])('blocks %j as %s', (text, category) => {
    expect(localFilter(text)).toEqual(blocked(category));
  });

  it.each([
    'That was a filthy cover drive',
    'What a killer yorker',
    'He murdered that ball',
    'Bowled him all ends up',
    'Absolute butchery from Rao',
    'chakka! what a shot',
    'kya chakka maara',
    'ball was way outside off',
    'balls remaining: 12',
    'Dickwella with the gloves',
    'Randiv to bowl the next over',
    'Pak is batting next week',
    'Nigeria qualified for the T20 World Cup',
    'shabash! darun khelchhe',
    'needs 39 off 21, rr 11.14',
    '141/4 after 16.3 overs',
    'last over went 4 6 1 0 4 6 1 1 2 4',
    'well played. in the end it was easy',
    'a dot ball to finish the over',
    'bc he was in form all season',
    'Scunthorpe fan watching from England',
    'class act, that innings',
    'He is a cocky batter but brilliant',
    'Is Rao the best finisher? 🔥',
    'देखो क्या शॉट है',
    'দারুণ খেলা',
    '<script>alert(1)</script>',
  ])('allows %j', (text) => {
    expect(localFilter(text)).toEqual({ allowed: true });
  });

  it('runs well under a millisecond per message', () => {
    const text = 'that was a filthy cover drive, 141/4 after 16.3, needs 39 off 21'.repeat(4);
    const start = performance.now();
    for (let i = 0; i < 1000; i++) localFilter(text);
    expect((performance.now() - start) / 1000).toBeLessThan(1);
  });
});
