'use client';
// The Predict tab (DESIGN.md Predict card, Leaderboard): pick how many runs the next over goes
// for, watch the window close, see the result, and where that leaves you on the board.
import type { Bucket, Prediction } from '@krikbuzz/shared';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import { signOut, type Session } from '@/lib/session';
import { useMatchView } from '@/lib/use-match-feed';
import { currentOver, type MatchStore, type MatchView } from '@/stores/match-store';
import { Icon } from '../ui/Icon';
import { LeaderboardPanel } from './LeaderboardPanel';

const BUCKETS: Array<{ bucket: Bucket; label: string; range: string }> = [
  { bucket: '0-5', label: 'Quiet', range: '0–5' },
  { bucket: '6-10', label: 'Steady', range: '6–10' },
  { bucket: '11+', label: 'Big over', range: '11+' },
];
// The three ranges as one joined scale, low to high (DESIGN.md Predict card): neutral until a pick
// fills its segment with the accent. No per-range colours, stripes or separate tiles.
const SCALE =
  'grid grid-cols-3 divide-x divide-hairline overflow-hidden rounded-card border border-hairline bg-surface-2';
const SEGMENT =
  'flex h-20 flex-col items-center justify-center gap-0.5 transition-colors duration-150';
const RANGE = 'text-[22px] leading-7 font-semibold tabular-nums';

const rangeOf = (b: Bucket) => BUCKETS.find((x) => x.bucket === b)!.range;

interface Detail {
  match: { ballIntervalMs: number; oversPerInnings: number };
  predictableOvers: Array<{ innings: 1 | 2; over: number }>;
}

const selectWindow = (v: MatchView) => v.window;
const selectBalls = (v: MatchView) => v.balls;
const selectState = (v: MatchView) => v.state;

export function PredictPanel({
  matchId,
  store,
  session,
}: {
  matchId: string;
  store: MatchStore;
  session: Session | null;
}) {
  const predictionWindow = useMatchView(store, selectWindow);
  const balls = useMatchView(store, selectBalls);
  const state = useMatchView(store, selectState);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [mine, setMine] = useState<Prediction[]>([]);
  const [sending, setSending] = useState<Bucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/matches/${encodeURIComponent(matchId)}`;

  // Which over is open: re-read whenever a window opens or locks.
  useEffect(() => {
    const ctrl = new AbortController();
    void api<Detail>(base, { signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) {
        setDetail(r.data);
        setDetailError(null);
      } else setDetailError(r.message);
    });
    return () => ctrl.abort();
  }, [base, predictionWindow?.atSeq, predictionWindow?.status]);

  const token = session?.token ?? null;
  const loadMine = useCallback(async () => {
    if (!token) return setMine([]);
    const r = await api<{ predictions: Prediction[] }>(`${base}/predictions/me?scope=game`, {
      token,
    });
    if (r.ok) setMine(r.data.predictions);
    else if (r.status === 401) signOut();
  }, [base, token]);
  useEffect(() => {
    void loadMine();
  }, [loadMine, predictionWindow?.atSeq]);

  const forced = useForcedState();
  const real = detail?.predictableOvers[0] ?? null;
  const next = forced === 'loading' ? null : real;
  const signedIn = session !== null && forced !== 'empty';
  // The server's own words for a locked over, so the forced state reads like the real one.
  const forcedError = real
    ? `Predictions for over ${real.over + 1} of innings ${real.innings} are closed.`
    : 'Predictions for this over are closed.';
  const shownError = forced === 'error' ? forcedError : (error ?? detailError);
  const pick = next
    ? mine.find((p) => p.game === state?.game && p.innings === next.innings && p.over === next.over)
    : undefined;

  // The over being bowled, and the fan's pick for it, now locked.
  const over = useMemo(() => currentOver({ balls }), [balls]);
  const last = over.at(-1);
  const inPlay =
    last && over.filter((b) => b.isLegal).length < 6
      ? mine.find(
          (p) =>
            p.game === last.game &&
            p.innings === last.innings &&
            p.over === last.over &&
            (p.status === 'open' || p.status === 'locked'),
        )
      : undefined;

  // Countdown: the open over locks when the one in progress ends.
  const legalLeft =
    last && next && next.innings === last.innings && next.over === last.over + 1
      ? 6 - over.filter((b) => b.isLegal).length
      : null;
  const interval = detail?.match.ballIntervalMs ?? null;

  const predict = async (bucket: Bucket) => {
    if (!token || !next) return;
    setSending(bucket);
    setError(null);
    const r = await api<{ prediction: Prediction }>(`${base}/predictions`, {
      method: 'POST',
      token,
      body: { innings: next.innings, over: next.over, bucket },
    });
    setSending(null);
    if (r.ok) setMine((m) => [r.data.prediction, ...m]);
    else if (r.code === 'PREDICTION_EXISTS') {
      const existing = r.details.prediction as Prediction | undefined;
      if (existing) setMine((m) => [existing, ...m]);
    } else if (r.status === 401) signOut();
    else setError(r.message);
  };

  return (
    <div className="flex flex-col gap-6 px-4 py-4 sm:px-6">
      <section aria-labelledby="predict-title" className="flex flex-col gap-4">
        <div>
          <h2 id="predict-title" className="type-display">
            {next
              ? `Over ${next.over + 1}${next.innings !== state?.innings ? ' · 2nd innings' : ''}`
              : 'Predict'}
          </h2>
          <p className="type-small text-muted">Locks when the first ball is bowled</p>
        </div>

        {/* A server message takes the countdown's place (DESIGN.md states table). */}
        {shownError ? (
          <p className="type-small border-l-2 border-wicket pl-3" role="status">
            {shownError}
          </p>
        ) : forced === 'loading' ? null : legalLeft !== null && interval ? (
          <Countdown legalLeft={legalLeft} interval={interval} seq={last?.seq ?? 0} />
        ) : null}

        {!signedIn ? (
          // Signed out: the same three ranges, disabled (DESIGN.md states table), so the game is
          // on show, with the scoring rule and the way in.
          <div className="flex flex-col gap-4">
            <div className={SCALE} role="group" aria-label="Runs in the over">
              {BUCKETS.map(({ bucket, label, range }) => (
                <button
                  key={bucket}
                  data-bucket={bucket}
                  type="button"
                  disabled
                  className={`${SEGMENT} text-ink`}
                >
                  <span className={RANGE}>{range}</span>
                  <span className="type-small text-muted">{label}</span>
                </button>
              ))}
            </div>
            <p>
              Sign in to predict the next over. An exact call scores 10 points, the range next to it
              3.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Link
                href={`/login?next=${encodeURIComponent(`/match/${matchId}`)}`}
                className="type-title grid h-12 flex-1 place-items-center rounded-control bg-accent px-5 font-semibold text-on-accent transition-transform hover:brightness-95 active:scale-[0.98]"
              >
                Sign in
              </Link>
              <Link
                href={`/signup?next=${encodeURIComponent(`/match/${matchId}`)}`}
                className="type-small flex h-11 items-center text-ink underline"
              >
                Create an account
              </Link>
            </div>
          </div>
        ) : (
          <div className={SCALE} role="group" aria-label="Runs in the over">
            {BUCKETS.map(({ bucket, label, range }) => {
              const chosen = pick?.bucket === bucket;
              const disabled = !next || !!pick || sending !== null;
              return (
                <button
                  key={bucket}
                  data-bucket={bucket}
                  type="button"
                  disabled={disabled}
                  aria-pressed={chosen}
                  onClick={() => void predict(bucket)}
                  className={`${SEGMENT} ${
                    chosen
                      ? 'bg-accent text-on-accent'
                      : pick
                        ? 'text-faint'
                        : 'text-ink hover:bg-surface active:bg-surface disabled:text-muted'
                  }`}
                >
                  <span className={`${RANGE} flex items-center gap-1.5`}>
                    {range}
                    {chosen ? <Icon name="check" /> : null}
                  </span>
                  <span className={`type-small ${chosen ? '' : 'text-muted'}`}>
                    {sending === bucket ? 'Saving…' : label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {pick && !forced ? (
          <p className="type-small text-muted">
            You picked {rangeOf(pick.bucket)} for over {pick.over + 1}.
          </p>
        ) : null}
        {inPlay && !forced ? (
          <p className="type-small rounded-control border border-accent px-3 py-2">
            Locked. Over {inPlay.over + 1} is underway, your pick {rangeOf(inPlay.bucket)}.
          </p>
        ) : null}
      </section>

      <LeaderboardPanel matchId={matchId} store={store} session={session} />
    </div>
  );
}

/** The 4px bar emptying until the open over locks; restarted by every ball. */
function Countdown({
  legalLeft,
  interval,
  seq,
}: {
  legalLeft: number;
  interval: number;
  seq: number;
}) {
  const total = 6 * interval;
  const left = legalLeft * interval;
  const [width, setWidth] = useState(left / total);
  useEffect(() => {
    setWidth(left / total);
    // Two frames: paint the full bar first, then let it empty over the time left.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setWidth(0));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [left, total, seq]);
  return (
    <div
      className="h-1 w-full overflow-hidden rounded-full bg-surface-2"
      role="progressbar"
      aria-label="Time until the over locks"
      aria-valuemin={0}
      aria-valuemax={6}
      aria-valuenow={legalLeft}
      aria-valuetext={`${legalLeft} ${legalLeft === 1 ? 'ball' : 'balls'} left`}
    >
      <div
        className="h-full bg-accent"
        style={{
          width: `${width * 100}%`,
          transition: width === 0 ? `width ${left}ms linear` : 'none',
        }}
      />
    </div>
  );
}
