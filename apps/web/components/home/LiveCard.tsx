'use client';
// The landing page's live card: the match as it stands, in the batting team's colour (the same
// score card as the match centre, styles/fills.css), refreshed every few seconds.
import type { MatchState, WireBall } from '@krikbuzz/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { DeliveryChip } from '../match/DeliveryChip';
import { RollingNumber } from '../ui/RollingNumber';

const REFRESH_MS = 4000;

export function LiveCard({ matchId }: { matchId: string }) {
  const [state, setState] = useState<MatchState | null>(null);
  const [recent, setRecent] = useState<WireBall[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    const load = async () => {
      const r = await api<{ state: MatchState | null }>(`/api/matches/${matchId}`, {
        signal: ctrl.signal,
      });
      if (!r.ok || !r.data.state || ctrl.signal.aborted) return;
      const s = r.data.state;
      setState(s);
      const since = Math.max(0, s.lastSeq - 6);
      const b = await api<{ balls: WireBall[] }>(
        `/api/matches/${matchId}/balls?since=${since}&limit=6`,
        { signal: ctrl.signal },
      );
      if (b.ok && !ctrl.signal.aborted) setRecent(b.data.balls.slice(-6));
    };
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [matchId]);

  if (!state) {
    return (
      <span
        role="status"
        aria-label="Loading the live match"
        className="block h-72 rounded-sheet bg-surface-2 animate-skeleton"
      />
    );
  }
  const { score } = state;
  return (
    <Link
      href={`/match/${matchId}`}
      data-team-card
      data-team={state.battingTeam.id}
      className="flex flex-col gap-5 rounded-sheet p-5 shadow-raised transition-transform active:scale-[0.99] sm:p-6"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="type-small flex items-center gap-2 rounded-full bg-surface-2 px-3 py-1">
          <span className="size-2 rounded-full bg-wicket animate-breath" aria-hidden />
          Live · {state.innings === 1 ? '1st' : '2nd'} innings
        </span>
        <span className="type-small text-muted">
          {state.battingTeam.shortName} v {state.bowlingTeam.shortName}
        </span>
      </span>

      <span className="flex flex-col gap-1">
        <span className="type-title">{state.battingTeam.name}</span>
        <span className="flex items-baseline gap-3">
          <span className="type-hero">
            <span aria-hidden="true">
              <RollingNumber value={score.runs} />/<RollingNumber value={score.wickets} />
            </span>
            <span className="sr-only">
              {score.runs}/{score.wickets}
            </span>
          </span>
          <span className="type-title text-muted">{score.overs} ov</span>
        </span>
        <span className="type-small text-muted">
          {score.target !== null
            ? `Chasing ${score.target}${state.requiredRate !== null ? ` · need ${state.requiredRate.toFixed(2)} an over` : ''}`
            : `Run rate ${score.runRate.toFixed(2)} · ${state.bowlingTeam.name} to chase`}
        </span>
      </span>

      <span className="type-small flex flex-col gap-0.5">
        <span>
          {state.striker.name}* {state.striker.runs} ({state.striker.balls})
          <span className="text-muted"> · </span>
          {state.nonStriker.name} {state.nonStriker.runs} ({state.nonStriker.balls})
        </span>
        {state.bowler ? (
          <span className="text-muted">
            {state.bowler.name} {state.bowler.wickets}-{state.bowler.runs} ({state.bowler.overs})
          </span>
        ) : null}
      </span>

      <span className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
        <ol className="flex gap-1.5" aria-label="Last six deliveries">
          {recent.map((b) => (
            <li key={b.seq}>
              <DeliveryChip ball={b} />
            </li>
          ))}
        </ol>
        <span className="type-small shrink-0 font-medium underline underline-offset-4">
          Open match
        </span>
      </span>
    </Link>
  );
}
