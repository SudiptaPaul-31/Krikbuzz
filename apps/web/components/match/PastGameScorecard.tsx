'use client';
// A finished game's full scorecard (DESIGN.md Earlier games): opened from its card, in a modal
// <dialog>. The game's balls come from the replay route by `seq` range and go through the same
// shared scorer as the live Scorecard tab, so both cards always agree.
import type { BallMessage, GameResultCard } from '@krikbuzz/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { inningsOvers } from '@/lib/over-charts';
import { inningsCards } from '@/lib/scorecard';
import { Icon } from '../ui/Icon';
import { Segmented } from '../ui/Segmented';
import { OverCharts } from './OverCharts';
import { InningsTables } from './ScorecardPanel';

export function PastGameScorecard({
  matchId,
  result,
  onClose,
}: {
  matchId: string;
  result: GameResultCard;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [balls, setBalls] = useState<BallMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<1 | 2>(1);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    const { from, to } = result.seqs;
    void api<{ balls: BallMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${from - 1}&limit=${to - from + 1}`,
      { signal: ctrl.signal },
    ).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) setBalls(r.data.balls.filter((b) => b.game === result.game));
      else setFailed(true);
    });
    return () => ctrl.abort();
  }, [matchId, result]);

  // Balls carry no team; the result card names who batted in each innings.
  const cards = useMemo(
    () =>
      balls
        ? inningsCards(balls, null).map((c) => ({
            ...c,
            team: result.innings[c.innings - 1]?.team ?? c.team,
          }))
        : [],
    [balls, result],
  );
  const series = useMemo(
    () =>
      balls
        ? inningsOvers(balls, result.game, {
            1: cards.find((c) => c.innings === 1)?.team ?? null,
            2: cards.find((c) => c.innings === 2)?.team ?? null,
          })
        : [],
    [balls, cards, result.game],
  );
  const shown = cards.find((c) => c.innings === picked) ?? cards[0];

  return (
    <dialog
      ref={ref}
      aria-labelledby="past-game-title"
      onClose={onClose}
      onClick={(e) => {
        // A tap on the backdrop (the dialog element itself, outside its content) closes it.
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className="m-auto h-[100dvh] max-h-[100dvh] w-full max-w-[640px] bg-bg p-0 text-ink backdrop:bg-black/60 sm:h-[90dvh] sm:rounded-card"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-hairline px-4 py-3 sm:px-6">
          <div className="flex flex-col">
            <h2 id="past-game-title" className="type-title">
              Game {result.game}
            </h2>
            <p className="type-small text-accent-ink">{result.result}</p>
          </div>
          <button
            type="button"
            aria-label="Close scorecard"
            onClick={() => ref.current?.close()}
            className="grid size-11 place-items-center rounded-full text-muted hover:text-ink"
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6">
          {failed ? (
            <p role="alert">Couldn&apos;t load this game. Close it and try again.</p>
          ) : !shown ? (
            <div role="status" aria-label="Loading the scorecard" className="flex flex-col gap-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <span key={i} className="h-6 rounded-chip bg-surface-2 animate-skeleton" />
              ))}
            </div>
          ) : (
            <>
              <Segmented
                label="Innings"
                value={String(shown.innings)}
                options={cards.map((c) => ({
                  value: String(c.innings),
                  label: `${c.team?.shortName ?? `Innings ${c.innings}`} · ${c.innings === 1 ? '1st' : '2nd'}`,
                }))}
                onChange={(v) => setPicked(Number(v) as 1 | 2)}
              />
              <InningsTables card={shown} />
              <OverCharts series={series} shown={shown.innings} />
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
