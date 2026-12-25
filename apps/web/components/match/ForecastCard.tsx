'use client';
// Fan forecast (DESIGN.md Fan forecast): "Who wins this game?" Two team buttons and a split bar
// of real votes, never a modelled probability. Votes are open in the first innings; after that
// the bar stays as the fans' call. Re-read every 20 s and whenever the innings or game changes.
import type { Forecast } from '@krikbuzz/shared';
import { useCallback, useEffect, useState } from 'react';
import { GuestButton } from '@/components/auth/GuestButton';
import { api } from '@/lib/api';
import { forecastLine, shares } from '@/lib/forecast';
import { teamColour } from '@/lib/over-charts';
import { signOut, type Session } from '@/lib/session';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';

const selectGame = (v: MatchView) => v.state?.game ?? null;
const selectInnings = (v: MatchView) => v.state?.innings ?? null;

export function ForecastCard({
  matchId,
  store,
  session,
}: {
  matchId: string;
  store: MatchStore;
  session: Session | null;
}) {
  const game = useMatchView(store, selectGame);
  const innings = useMatchView(store, selectInnings);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/matches/${encodeURIComponent(matchId)}/forecast`;
  const token = session?.token ?? null;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const r = await api<Forecast>(url, signal ? { token, signal } : { token });
      if (signal?.aborted) return;
      if (r.ok) setForecast(r.data);
      else if (r.status === 401) signOut();
    },
    [url, token],
  );
  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    const t = setInterval(() => void load(), 20_000);
    return () => {
      ctrl.abort();
      clearInterval(t);
    };
  }, [load, game, innings]);

  const vote = async (teamId: string) => {
    if (!token) return;
    setSending(teamId);
    setError(null);
    const r = await api<Forecast>(url, { method: 'POST', token, body: { teamId } });
    setSending(null);
    if (r.ok) setForecast(r.data);
    else {
      if (r.status === 401) signOut();
      setError(r.message);
      void load();
    }
  };

  if (!forecast) {
    return <div aria-hidden="true" className="h-36 rounded-card bg-surface-2 animate-skeleton" />;
  }
  const pct = shares(forecast);
  return (
    <section aria-labelledby="forecast-title" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="forecast-title" className="type-title">
          Fan forecast: who wins?
        </h2>
        <span className="type-small text-muted">{forecast.open ? 'Open' : 'Closed'}</span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {forecast.teams.map(({ team, votes }, i) => {
          const picked = forecast.mine === team.id;
          return (
            <button
              key={team.id}
              type="button"
              aria-pressed={picked}
              disabled={!token || !forecast.open || sending !== null}
              onClick={() => void vote(team.id)}
              className={`flex h-16 items-center justify-between gap-2 rounded-card border px-3 text-left transition-colors duration-150 disabled:cursor-default ${
                picked
                  ? 'border-accent bg-accent text-on-accent'
                  : 'border-hairline bg-surface-2 enabled:hover:border-faint'
              }`}
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-3 rounded-full ring-2 ring-surface"
                  style={{ background: teamColour(team) }}
                />
                <span className="flex flex-col">
                  <span className="font-semibold">{team.shortName}</span>
                  <span className={`type-small ${picked ? '' : 'text-muted'}`}>
                    {sending === team.id
                      ? 'Saving…'
                      : picked
                        ? 'Your pick'
                        : `${votes} vote${votes === 1 ? '' : 's'}`}
                  </span>
                </span>
              </span>
              <span className="text-[22px] leading-7 font-semibold tabular-nums">
                {forecast.total ? `${pct[i]}%` : '–'}
              </span>
            </button>
          );
        })}
      </div>

      <div
        role="img"
        aria-label={forecastLine(forecast)}
        className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-2"
      >
        {forecast.total > 0
          ? forecast.teams.map(({ team }, i) =>
              pct[i] ? (
                <span
                  key={team.id}
                  className="h-full transition-[width] duration-300"
                  style={{ width: `${pct[i]}%`, background: teamColour(team) }}
                />
              ) : null,
            )
          : null}
      </div>
      <p className="type-small text-muted">{forecastLine(forecast)}</p>

      {error ? (
        <p role="alert" className="type-small border-l-2 border-wicket pl-2">
          {error}
        </p>
      ) : null}
      {!token && forecast.open ? (
        <div className="flex flex-wrap items-center gap-x-2 type-small text-muted">
          <GuestButton variant="link" label="Join as a guest" /> to back a team.
        </div>
      ) : null}
    </section>
  );
}
