'use client';
// The Scorecard tab: both innings of the current game, built in the browser with the shared scorer
// from this game's balls (fetched once, then kept current by the live feed).
import type { BallMessage } from '@krikbuzz/shared';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import { inningsCards, type InningsCard } from '@/lib/scorecard';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';
import { Segmented } from '../ui/Segmented';

const selectState = (v: MatchView) => v.state;
const selectBalls = (v: MatchView) => v.balls;

/** A 20-over game is about 260 deliveries; this reaches back past its first ball. */
const LOOKBACK = 450;

export function ScorecardPanel({ matchId, store }: { matchId: string; store: MatchStore }) {
  const state = useMatchView(store, selectState);
  const live = useMatchView(store, selectBalls);
  const [history, setHistory] = useState<BallMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const game = state?.game;

  useEffect(() => {
    if (game === undefined || !state) return;
    const ctrl = new AbortController();
    const since = Math.max(0, state.lastSeq - LOOKBACK);
    void api<{ balls: BallMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=${LOOKBACK + 50}`,
      { signal: ctrl.signal },
    ).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) setHistory(r.data.balls.filter((b) => b.game === game));
      else setFailed(true);
    });
    return () => ctrl.abort();
    // Only when the game changes: the live feed keeps it current after that.
  }, [matchId, game]);

  const cards = useMemo(() => {
    const bySeq = new Map<number, BallMessage>();
    for (const b of history ?? []) bySeq.set(b.seq, b);
    for (const b of live) bySeq.set(b.seq, b);
    return inningsCards([...bySeq.values()], state);
  }, [history, live, state]);

  const [picked, setPicked] = useState<1 | 2 | null>(null);
  const forced = useForcedState();
  const shown =
    forced === 'empty'
      ? undefined
      : (cards.find((c) => c.innings === (picked ?? state?.innings)) ?? cards.at(-1));
  const offline = failed || forced === 'error';

  if (forced === 'loading' || !state || (history === null && !failed && !forced)) {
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
        <p className="type-small text-muted">Offline, as of {state.score.overs} ov</p>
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
    </div>
  );
}

function InningsTables({ card }: { card: InningsCard }) {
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
