// A direct view of the feed's connection state (DESIGN.md Connection pill, ARCHITECTURE §7.6).
import type { ConnectionStatus } from '@/lib/ws-client';

interface ConnectionPillProps {
  status: ConnectionStatus;
  caughtUp: number | null;
  /** Overs of the last ball seen, for "OFFLINE · 16.3 OV". */
  overs: string | null;
}

const PILL = 'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 type-label';

export function ConnectionPill({ status, caughtUp, overs }: ConnectionPillProps) {
  let body;
  if (status === 'live' && caughtUp) {
    body = (
      <span className={`${PILL} bg-surface-2 text-ink`}>
        Caught up {caughtUp} {caughtUp === 1 ? 'ball' : 'balls'}
      </span>
    );
  } else if (status === 'live') {
    body = (
      <span className={`${PILL} bg-surface-2 text-ink`}>
        <span aria-hidden="true" className="size-2 rounded-full bg-wicket animate-breath" />
        Live
      </span>
    );
  } else if (status === 'offline') {
    body = (
      <span className={`${PILL} border border-hairline text-muted`}>
        Offline{overs ? ` · ${overs} ov` : ''}
      </span>
    );
  } else {
    body = (
      <span className={`${PILL} bg-surface-2 text-muted`}>
        <span
          aria-hidden="true"
          className="size-3 rounded-full border-2 border-faint border-t-transparent animate-spin-slow"
        />
        {status === 'connecting' ? 'Connecting' : 'Reconnecting'}
      </span>
    );
  }
  return (
    <span role="status" className="shrink-0">
      {body}
    </span>
  );
}
