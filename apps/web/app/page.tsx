import Link from 'next/link';
import { MatchList, type MatchSummary } from '@/components/match/MatchList';
import { Features } from '@/components/home/Features';
import { HeroActions, HomeAccount, HomeNav } from '@/components/home/HomeNav';
import { LiveCard } from '@/components/home/LiveCard';
import { TopPredictors } from '@/components/home/TopPredictors';
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';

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

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const [initial, { state }] = await Promise.all([loadMatches(), searchParams]);
  // With one match the live card already is the list; show the list when there is a choice,
  // when it couldn't load here (the browser tries again), or for a forced state preview.
  const showList = initial === null || initial.length !== 1 || state !== undefined;
  // The match the landing page shows: the first live one, else the first at all.
  const featured =
    initial?.find((m) => m.status === 'live')?.id ?? initial?.[0]?.id ?? DEFAULT_MATCH_ID;
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1120px] flex-col px-4 pb-[env(safe-area-inset-bottom)] sm:px-6">
      <HomeNav />
      <main id="main" className="flex flex-col gap-12 pt-6 pb-12 md:gap-16 md:pt-12">
        <section className="grid items-center gap-8 md:grid-cols-[1.1fr_1fr] md:gap-12">
          <div className="flex flex-col gap-5">
            <h1 className="type-hero">Every ball, live. Call the next over.</h1>
            <p className="max-w-[46ch] text-muted">
              A T20 match that never stops. Follow it ball by ball, predict each over&apos;s runs
              against other fans, and ask the scorebook anything about the game.
            </p>
            <HeroActions matchId={featured} />
          </div>
          <LiveCard matchId={featured} />
        </section>

        <Features />

        <TopPredictors matchId={featured} />

        {showList ? (
          <section aria-labelledby="matches-heading" className="flex flex-col gap-4">
            <h2 id="matches-heading" className="type-display">
              Matches
            </h2>
            <MatchList initial={initial} />
          </section>
        ) : null}
      </main>
      <footer className="type-small flex flex-col gap-2 border-t border-hairline py-6 text-muted">
        <HomeAccount />
        <p>
          Krikbuzz Live · a simulated match, played around the clock ·{' '}
          <Link href="/privacy" className="underline">
            Privacy
          </Link>
        </p>
      </footer>
    </div>
  );
}
