import Link from 'next/link';
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';
import { PageShell } from '@/components/ui/PageShell';

export default function HomePage() {
  return (
    <PageShell title="Matches">
      <p className="text-muted">The always-live match appears here once the feed is running.</p>
      <Link
        href={`/match/${DEFAULT_MATCH_ID}`}
        className="flex items-center justify-between rounded-card border border-hairline bg-surface p-4"
      >
        <span className="type-title">Demo match</span>
        <span className="type-label text-muted">Open</span>
      </Link>
    </PageShell>
  );
}
