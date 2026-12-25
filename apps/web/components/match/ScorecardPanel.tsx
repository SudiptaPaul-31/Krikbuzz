'use client';
// The Scorecard tab: both innings of the current game, built in the browser with the shared scorer
// from this game's balls (MatchCentre fetches them once, the live feed keeps them current). Offline,
// it shows the card saved on the device (lib/offline-store.ts) with the overs it was saved at.
import type { MatchState } from '@krikbuzz/shared';
import { useEffect, useMemo, useState } from 'react';
import { useForcedState } from '@/lib/forced-state';
import { loadScorecard, type SavedScorecard } from '@/lib/offline-store';
import { inningsOvers } from '@/lib/over-charts';
import { inningsCards, type InningsCard } from '@/lib/scorecard';
import type { GameBalls } from '@/lib/use-game-balls';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';
import { Segmented } from '../ui/Segmented';
import { EarlierGames } from './EarlierGames';
import { OverCharts } from './OverCharts';

const selectState = (v: MatchView) => v.state;
const selectStatus = (v: MatchView) => v.connection.status;

export function ScorecardPanel({
  matchId,
  store,
  game,
}: {
  matchId: string;
  store: MatchStore;
  game: GameBalls;
}) {
  const liveState = useMatchView(store, selectState);
  const status = useMatchView(store, selectStatus);
  const forced = useForcedState();

  // The saved card stands in when this page has no data of its own (opened offline, or the
  // history request failed).
  const needSaved = game.failed || (liveState === null && status === 'offline');
  const [saved, setSaved] = useState<SavedScorecard | null>(null);
  useEffect(() => {
    if (!needSaved) return;
    let live = true;
    void loadScorecard(matchId).then((c) => {
      if (live) setSaved(c);
    });
    return () => {
      live = false;
    };
  }, [needSaved, matchId]);

  const fromSaved = needSaved && saved !== null && (game.balls === null || liveState === null);
  const state: MatchState | null = fromSaved ? saved.state : liveState;
  const balls = fromSaved ? saved.balls : game.balls;
  const cards = useMemo(() => (balls ? inningsCards(balls, state) : []), [balls, state]);
  const series = useMemo(
    () =>
      balls && state
        ? inningsOvers(balls, state.game, {
            1: cards.find((c) => c.innings === 1)?.team ?? null,
            2: cards.find((c) => c.innings === 2)?.team ?? null,
          })
        : [],
    [balls, state, cards],
  );

  const [picked, setPicked] = useState<1 | 2 | null>(null);
  const shown =
    forced === 'empty'
      ? undefined
      : (cards.find((c) => c.innings === (picked ?? state?.innings)) ?? cards.at(-1));
  const offline = forced === 'error' || fromSaved || status === 'offline' || game.failed;

  if (forced === 'loading' || !state || (balls === null && !forced)) {
    return (
      <div
        role="status"
        className="flex flex-col gap-2 px-4 py-4 sm:px-6"
        aria-label="Loading the scorecard"
      >
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className="h-6 rounded-chip bg-surface-2 animate-skeleton" />
        ))}
      </div>
    );
  }
  if (!shown || shown.score === null) {
    return <p className="px-4 py-6 sm:px-6">Innings not started.</p>;
  }

  return (
    <div className="flex flex-col gap-4 px-4 py-4 sm:px-6">
      {offline ? (
        <p className="type-small text-muted">
          Offline, as of {cards.at(-1)?.score?.overs ?? state.score.overs} ov
        </p>
      ) : null}
      {cards.length > 1 ? (
        <Segmented
          label="Innings"
          value={String(shown.innings)}
          options={cards.map((c) => ({
            value: String(c.innings),
            label: `${c.team?.shortName ?? `Innings ${c.innings}`} · ${c.innings === 1 ? '1st' : '2nd'}`,
          }))}
          onChange={(v) => setPicked(Number(v) as 1 | 2)}
        />
      ) : null}
      <InningsTables card={shown} />
      <OverCharts series={series} shown={shown.innings} />
      {offline ? null : <EarlierGames matchId={matchId} game={state.game} />}
    </div>
  );
}

export function InningsTables({ card }: { card: InningsCard }) {
  const score = card.score!;
  return (
    <section aria-labelledby={`innings-${card.innings}`} className="flex flex-col gap-4">
      <h2 id={`innings-${card.innings}`} className="flex items-baseline justify-between gap-2">
        <span className="type-title">{card.team?.name ?? `Innings ${card.innings}`}</span>
        <span className="type-title">
          {score.runs}/{score.wickets}{' '}
          <span className="type-small text-muted">({score.overs} ov)</span>
        </span>
      </h2>

      <table className="type-small w-full">
        <caption className="sr-only">Batting</caption>
        <thead className="type-label text-muted">
          <tr className="border-b border-hairline">
            <th scope="col" className="py-2 text-left font-[inherit]">
              Batter
            </th>
            <th scope="col" className="w-9 text-right font-[inherit]">
              R
            </th>
            <th scope="col" className="w-9 text-right font-[inherit]">
              B
            </th>
            <th scope="col" className="w-8 text-right font-[inherit]">
              4s
            </th>
            <th scope="col" className="w-8 text-right font-[inherit]">
              6s
            </th>
            <th scope="col" className="w-12 text-right font-[inherit]">
              SR
            </th>
          </tr>
        </thead>
        <tbody>
          {card.batting.map((r) => (
            <tr key={r.playerId} className="border-b border-hairline">
              <th scope="row" className="py-2 text-left font-normal">
                <span className="block text-ink">{r.name}</span>
                <span className="block text-muted">{r.status}</span>
              </th>
              <td className="text-right font-semibold">{r.runs}</td>
              <td className="text-right text-muted">{r.balls}</td>
              <td className="text-right text-muted">{r.fours}</td>
              <td className="text-right text-muted">{r.sixes}</td>
              <td className="text-right text-muted">{r.strikeRate}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="type-small text-muted">
        Extras {card.extras.total} (wd {card.extras.wides}, nb {card.extras.noBalls}, b{' '}
        {card.extras.byes}, lb {card.extras.legByes})
      </p>

      <table className="type-small w-full">
        <caption className="sr-only">Bowling</caption>
        <thead className="type-label text-muted">
          <tr className="border-b border-hairline">
            <th scope="col" className="py-2 text-left font-[inherit]">
              Bowler
            </th>
            <th scope="col" className="w-10 text-right font-[inherit]">
              O
            </th>
            <th scope="col" className="w-8 text-right font-[inherit]">
              M
            </th>
            <th scope="col" className="w-9 text-right font-[inherit]">
              R
            </th>
            <th scope="col" className="w-8 text-right font-[inherit]">
              W
            </th>
            <th scope="col" className="w-12 text-right font-[inherit]">
              Econ
            </th>
          </tr>
        </thead>
        <tbody>
          {card.bowling.map((r) => (
            <tr key={r.playerId} className="border-b border-hairline">
              <th scope="row" className="py-2 text-left font-normal text-ink">
                {r.name}
              </th>
              <td className="text-right">{r.overs}</td>
              <td className="text-right text-muted">{r.maidens}</td>
              <td className="text-right text-muted">{r.runs}</td>
              <td className="text-right font-semibold">{r.wickets}</td>
              <td className="text-right text-muted">{r.economy.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {card.fallOfWickets.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="type-label text-muted">Fall of wickets</h3>
          <p className="type-small">
            {card.fallOfWickets
              .map((f) => `${f.runs}/${f.wicket} (${f.name}, ${f.overs})`)
              .join(' · ')}
          </p>
        </div>
      ) : null}
    </section>
  );
}
