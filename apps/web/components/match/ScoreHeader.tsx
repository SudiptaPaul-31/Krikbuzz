// The sticky scoreboard header (DESIGN.md Scoreboard header): team and connection, score and
// rates, the batters and bowler, and the over strip. After 80px of scroll it collapses to one
// 56px row: score, overs, the last three chips and the pill.
import type { BallMessage, MatchState, Score } from '@krikbuzz/shared';
import { dismissalLine } from '@/lib/delivery';
import { useMoment } from '@/lib/use-moment';
import { useUmpireSignal } from '@/lib/umpire-signal';
import { useWicketWalk } from '@/lib/wicket-walk';
import { RollingNumber } from '../ui/RollingNumber';
import { BoundaryRain } from './BoundaryRain';
import { MomentPop } from './MomentPop';
import type { ConnectionStatus } from '@/lib/ws-client';
import { ConnectionPill } from './ConnectionPill';
import { DeliveryChip } from './DeliveryChip';
import { HeaderMenu } from './HeaderMenu';
import { OverStrip } from './OverStrip';

interface ScoreHeaderProps {
  state: MatchState | null;
  score: Score | null;
  over: BallMessage[];
  recent: BallMessage[];
  connection: { status: ConnectionStatus; caughtUp: number | null };
  collapsed?: boolean;
}

export function ScoreHeader({
  state,
  score,
  over,
  recent,
  connection,
  collapsed = false,
}: ScoreHeaderProps) {
  const moment = useMoment(recent.at(-1));
  const walk = useWicketWalk(moment, state);
  const umpire = useUmpireSignal(recent.at(-1));
  // The header block's background sits on the sticky wrapper; the wash lies over it.
  const wash =
    moment?.kind === 'wicket' ? (
      <span
        key={`wash-${moment.ball.seq}`}
        aria-hidden="true"
        className="wicket-wash pointer-events-none absolute inset-0 -z-10"
      />
    ) : null;
  // The 2px rule that sweeps the bottom edge once on a boundary or a wicket.
  const sweep = moment ? (
    <span
      key={moment.ball.seq}
      aria-hidden="true"
      className={`animate-sweep pointer-events-none absolute inset-x-0 bottom-0 h-0.5 ${
        moment.kind === 'wicket' ? 'bg-wicket' : moment.kind === 'six' ? 'bg-six' : 'bg-four'
      }`}
    />
  ) : null;
  const pill = (
    <ConnectionPill
      status={connection.status}
      caughtUp={connection.caughtUp}
      overs={score?.overs ?? null}
    />
  );
  if (collapsed && state && score) {
    return (
      <header
        data-team-card
        data-team={state.battingTeam.id}
        className={`relative flex h-14 items-center gap-3 border-b border-hairline px-4 sm:px-6`}
      >
        <p
          className="type-title flex items-baseline gap-1.5"
          aria-label={`${state.battingTeam.name} ${score.runs} for ${score.wickets} after ${score.overs} overs`}
        >
          <span className="font-semibold">
            <RollingNumber value={score.runs} />/<RollingNumber value={score.wickets} />
          </span>
          <span className="type-small text-muted">· {score.overs} ov</span>
        </p>
        <ol className="flex flex-1 gap-1" aria-label="Last three deliveries">
          {recent.slice(-3).map((b) => (
            <li key={b.seq}>
              <DeliveryChip ball={b} />
            </li>
          ))}
        </ol>
        {pill}
        {wash}
        {sweep}
      </header>
    );
  }
  return (
    <header
      data-team-card
      data-team={state?.battingTeam.id}
      className={`relative z-20 flex flex-col gap-3 border-b border-hairline px-4 pt-3 pb-4 sm:px-6`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="type-label text-muted">
          {state
            ? `${state.battingTeam.shortName} v ${state.bowlingTeam.shortName}`
            : 'Krikbuzz Live'}
        </span>
        <div className="flex items-center gap-1">
          {pill}
          <HeaderMenu />
        </div>
      </div>

      {state && score ? (
        <>
          <div className="flex items-end justify-between gap-4">
            <p
              className="flex items-baseline gap-2"
              aria-label={`${state.battingTeam.name} ${score.runs} for ${score.wickets} after ${score.overs} overs`}
            >
              <span className="type-score">
                <RollingNumber value={score.runs} />/<RollingNumber value={score.wickets} />
              </span>
              <span className="type-title text-muted">{score.overs} ov</span>
            </p>
            <dl className="type-small grid grid-cols-[auto_auto] gap-x-2 text-right text-muted">
              {score.target !== null ? (
                <>
                  <dt className="type-label self-center">Target</dt>
                  <dd className="text-ink">{score.target}</dd>
                  {state.requiredRate !== null ? (
                    <>
                      <dt className="type-label self-center">Need</dt>
                      <dd className="text-ink">{state.requiredRate.toFixed(2)}</dd>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  <dt className="type-label self-center">Run rate</dt>
                  <dd className="text-ink">{score.runRate.toFixed(2)}</dd>
                </>
              )}
            </dl>
          </div>

          {moment?.kind === 'wicket' ? (
            <p className="type-small animate-fade-in" aria-hidden="true">
              <span className="type-label mr-2 text-ink">Wicket</span>
              {dismissalLine(moment.ball)}
            </p>
          ) : null}

          <ul className="type-small flex flex-col gap-0.5" aria-label="At the crease">
            <li>
              {state.striker.name}
              <span className="text-accent-ink" aria-label=" on strike">
                *
              </span>{' '}
              <span className="text-muted">
                {state.striker.runs} ({state.striker.balls})
              </span>
            </li>
            <li>
              {state.nonStriker.name}{' '}
              <span className="text-muted">
                {state.nonStriker.runs} ({state.nonStriker.balls})
              </span>
            </li>
            {state.bowler ? (
              <li>
                {state.bowler.name}{' '}
                <span
                  className="text-muted"
                  aria-label={`${state.bowler.wickets} for ${state.bowler.runs} in ${state.bowler.overs} overs`}
                >
                  {state.bowler.wickets}-{state.bowler.runs} ({state.bowler.overs})
                </span>
              </li>
            ) : null}
          </ul>

          <OverStrip over={over} recent={recent} walk={walk} umpire={umpire} />
          <MomentPop moment={moment} />
          <BoundaryRain moment={moment} />
        </>
      ) : (
        <div role="status" className="flex flex-col gap-3" aria-label="Loading the score">
          {/* Same heights as the score row, the crease list and the over strip, so nothing below
              moves when the first snapshot arrives. */}
          <span className="h-11 w-40 rounded-chip bg-surface-2 animate-skeleton" />
          <span className="h-15 w-56 rounded-chip bg-surface-2 animate-skeleton" />
          <span className="h-10 rounded-chip bg-surface-2 animate-skeleton" />
        </div>
      )}
      {wash}
      {sweep}
    </header>
  );
}
