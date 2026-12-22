// `pnpm seed:game` (TESTING §5): plays the seed game (seed 42) in memory and prints its known
// scorecard. `--games <n>` plays more; `--write-expectations` saves the innings totals to
// test/ai/fixtures/seed-game.json so a change to the seed or the outcome model shows up as a diff.
// It never touches the database.
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { playSeedGames, SEED_GAME } from './sim/seed-game.js';

const { values } = parseArgs({
  // pnpm passes its `--` separator through.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    games: { type: 'string', default: '1' },
    'write-expectations': { type: 'boolean', default: false },
  },
});
const games = Math.max(1, Number(values.games) || 1);
const played = playSeedGames(games);
const innings = played.balls
  .filter((b) => b.events.some((e) => e.type === 'innings_end'))
  .map((b) => ({
    game: b.ball.game,
    innings: b.ball.innings,
    battingTeam: played.roster.team(b.ball.battingTeam).name,
    score: `${b.ball.score.runs}/${b.ball.score.wickets}`,
    overs: b.ball.score.overs,
    lastSeq: b.seq,
  }));

process.stdout.write(`Seed ${SEED_GAME.SEED}, ${games} game(s), ${played.balls.length} balls\n`);
for (const i of innings) {
  process.stdout.write(
    `game ${i.game} innings ${i.innings}: ${i.battingTeam} ${i.score} (${i.overs} ov), last seq ${i.lastSeq}\n`,
  );
}
if (values['write-expectations']) {
  const file = join(
    resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    'test/ai/fixtures/seed-game.json',
  );
  writeFileSync(file, `${JSON.stringify({ seed: SEED_GAME.SEED, games, innings }, null, 2)}\n`);
  process.stdout.write(`Wrote ${file}\n`);
}
