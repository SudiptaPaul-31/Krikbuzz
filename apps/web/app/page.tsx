import { MatchList, type MatchSummary } from '@/components/match/MatchList';
import { PageShell } from '@/components/ui/PageShell';

// Rendered per request so the list arrives with the HTML: on a slow phone link the cards then paint
// without waiting for the JavaScript (Lighthouse LCP, PLAN 4.4).
export const dynamic = 'force-dynamic';

/**
 * Reads the list from this same server. Any failure (slow, rate limited, not running behind the
 * API, as with `next dev` alone) returns null and the browser fetches it instead, as before.
 */
async function loadMatches(): Promise<MatchSummary[] | null> {
  const port = process.env.PORT;
  if (!port) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/matches`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { matches?: MatchSummary[] };
    return Array.isArray(body.matches) ? body.matches : null;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const initial = await loadMatches();
  return (
    <PageShell title="Matches">
      <MatchList initial={initial} />
    </PageShell>
  );
}
