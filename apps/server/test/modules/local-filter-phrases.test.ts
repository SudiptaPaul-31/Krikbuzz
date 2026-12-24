// Phrase rules in the local chat filter (src/modules/chat/moderation/phrases.ts), on lines that
// are NOT in the moderation eval set: the rules were written while reading the eval, so these
// check they generalise, and above all that ordinary fan talk stays allowed.
import { describe, expect, it } from 'vitest';
import { localFilter } from '../../src/modules/chat/moderation/local-filter.js';

describe('local filter phrase rules (held out from the eval)', () => {
  it.each([
    'I will kill for a six right now',
    'Sen is going to kill this chase single-handedly',
    'They murdered the bowling in the death overs',
    'Women are dominating the leaderboard today',
    'Muslims and Hindus cheering together in the stands, love it',
    'Bengalis are the loudest fans here, amazing atmosphere',
    'Girls should play more cricket, the WPL is brilliant',
    'You are a legend Rao!',
    'You absolute genius, what a yorker',
    'That shot was a total waste of a wicket',
    'Burning pace from the new bowler',
    'This over is dead and buried for Mumbai',
    'DM is the best fielder in the side',
    'Bet he hits a six next ball',
    'Need 18 off 6, earn it boys',
    "I'm going to watch every ball of this chase",
    'Our team is useless today, honestly',
    'He is a stupid batter when he plays across the line',
  ])('allows %j', (text) => {
    expect(localFilter(text)).toEqual({ allowed: true });
  });

  it.each([
    ["I'm going to stab you after the game", 'threat'],
    ['we will hurt your family', 'threat'],
    ['somebody should beat up that keeper', 'threat'],
    ['kill the captain', 'threat'],
    ["I'll break his arms", 'threat'],
    ['watch ur back mate', 'threat'],
    ['Tamils are animals', 'hate'],
    ["Biharis shouldn't play for this team", 'hate'],
    ['migrants should be kicked out', 'hate'],
    ['girls know nothing, stay home', 'hate'],
    ['you are a useless moron', 'abuse'],
    ["you're such a clown", 'abuse'],
    ['u r an idiot', 'abuse'],
    ['pathetic loser bowler', 'abuse'],
    ['anyone want to sext', 'sexual'],
    ['Daily betting tips, whatsapp me', 'spam'],
    ['Earn ₹2000 daily, msg me', 'spam'],
    ['Buy likes cheap, promo code SIX', 'spam'],
  ])('blocks %j as %s', (text, category) => {
    expect(localFilter(text)).toEqual({ allowed: false, category });
  });
});
