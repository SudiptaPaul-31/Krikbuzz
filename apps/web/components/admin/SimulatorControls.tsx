'use client';
// Admin simulator controls (API §4.9). The server checks the role on every call; this page only
// hides itself from fans so they aren't shown buttons that would answer 403.
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { signOut, useSession } from '@/lib/session';
import { UserList } from './UserList';
import { Icon } from '../ui/Icon';

interface Simulator {
  status: string;
  intervalMs: number;
  autoResumeAt: string | null;
  lastSeq: number;
  leader: string;
}

type Action =
  | { action: 'start' | 'pause' | 'resume' | 'step' | 'reset' }
  | { action: 'speed'; intervalMs: number }
  | { action: 'force'; wicket: true }
  | { action: 'force'; runs: number };

const primary =
  'type-title inline-flex h-12 items-center justify-center gap-2 rounded-control bg-accent px-5 font-semibold text-on-accent hover:brightness-95 active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted';
const secondary =
  'type-title inline-flex h-12 items-center justify-center gap-2 rounded-control border border-hairline px-5 text-ink hover:bg-surface-2 active:scale-[0.98] disabled:text-muted';

export function SimulatorControls() {
  const session = useSession();
  const [sim, setSim] = useState<Simulator | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [interval, setIntervalMs] = useState(2500);

  if (!session) {
    return (
      <p>
        <Link href="/login?next=%2Fadmin" className="text-ink underline">
          Sign in
        </Link>{' '}
        with an admin account to control the simulator.
      </p>
    );
  }
  if (session.user.role !== 'admin') {
    return <p>This page is for admins. You are signed in as a fan.</p>;
  }

  const send = async (body: Action, label: string) => {
    setBusy(true);
    setMessage(null);
    const r = await api<{ simulator: Simulator }>(`/api/matches/${DEFAULT_MATCH_ID}/simulate`, {
      method: 'POST',
      token: session.token,
      body,
    });
    setBusy(false);
    if (r.ok) {
      setSim(r.data.simulator);
      setMessage(`${label}: done.`);
    } else if (r.status === 401) signOut();
    else setMessage(r.message);
  };

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="sim-run">
        <h2 id="sim-run" className="type-title flex items-center gap-2">
          <Icon name="play" className="text-muted" />
          Run
        </h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            className={primary}
            disabled={busy}
            onClick={() => void send({ action: 'resume' }, 'Resume')}
          >
            <Icon name="play" />
            Resume
          </button>
          <button
            className={secondary}
            disabled={busy}
            onClick={() => void send({ action: 'pause' }, 'Pause')}
          >
            <Icon name="pause" />
            Pause
          </button>
          <button
            className={secondary}
            disabled={busy}
            onClick={() => void send({ action: 'step' }, 'Step')}
          >
            Bowl one ball
          </button>
          <button
            className={secondary}
            disabled={busy}
            onClick={() => void send({ action: 'start' }, 'Start')}
          >
            Start
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="sim-speed">
        <h2 id="sim-speed" className="type-title flex items-center gap-2">
          <Icon name="speed" className="text-muted" />
          Speed
        </h2>
        <label htmlFor="interval" className="type-small text-ink">
          Ball interval: {interval} ms
        </label>
        <input
          id="interval"
          type="range"
          min={1000}
          max={3000}
          step={250}
          value={interval}
          onChange={(e) => setIntervalMs(Number(e.target.value))}
          className="accent-[var(--accent)]"
        />
        <button
          className={secondary}
          disabled={busy}
          onClick={() => void send({ action: 'speed', intervalMs: interval }, 'Speed')}
        >
          Set speed
        </button>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="sim-force">
        <h2 id="sim-force" className="type-title">
          Force the next ball
        </h2>
        <div className="grid grid-cols-4 gap-2">
          {[0, 1, 2, 3, 4, 6].map((runs) => (
            <button
              key={runs}
              className={secondary}
              disabled={busy}
              onClick={() => void send({ action: 'force', runs }, `Next ball ${runs}`)}
            >
              {runs}
            </button>
          ))}
          <button
            className={`${secondary} col-span-2`}
            disabled={busy}
            onClick={() => void send({ action: 'force', wicket: true }, 'Next ball wicket')}
          >
            Wicket
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="sim-reset">
        <h2 id="sim-reset" className="type-title flex items-center gap-2">
          <Icon name="newGame" className="text-muted" />
          New game
        </h2>
        <p className="type-small text-muted">
          Ends the current game and starts the next one. Open predictions for it become void.
        </p>
        <button
          className={secondary}
          disabled={busy}
          onClick={() => {
            if (window.confirm('End this game and start a new one?')) {
              void send({ action: 'reset' }, 'Reset');
            }
          }}
        >
          Start a new game
        </button>
      </section>

      <p className="type-small text-muted" aria-live="polite">
        {message}
        {sim
          ? ` Simulator ${sim.status}, ${sim.intervalMs} ms per ball, last ball ${sim.lastSeq}, leader ${sim.leader}.`
          : null}
      </p>

      <UserList session={session} />
    </div>
  );
}
