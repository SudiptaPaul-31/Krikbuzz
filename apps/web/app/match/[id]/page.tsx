import { MatchId } from '@krikbuzz/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageShell } from '@/components/ui/PageShell';

interface MatchPageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = { title: 'Match centre' };

export default async function MatchPage({ params }: MatchPageProps) {
  const { id } = await params;
  if (!MatchId.safeParse(id).success) notFound();

  return (
    <PageShell title="Match centre">
      <section
        aria-label="Scoreboard"
        className="rounded-card border border-hairline bg-surface p-4"
      >
        <p className="type-label text-muted">Waiting for the first ball</p>
        <p className="type-score mt-2" aria-label="Score not available yet">
          –
        </p>
      </section>
      <p className="type-small text-muted">Match id: {id}</p>
    </PageShell>
  );
}
