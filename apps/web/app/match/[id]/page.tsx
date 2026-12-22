import { MatchId } from '@krikbuzz/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MatchCentre } from '@/components/match/MatchCentre';

interface MatchPageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = { title: 'Match centre' };

export default async function MatchPage({ params }: MatchPageProps) {
  const { id } = await params;
  if (!MatchId.safeParse(id).success) notFound();
  return <MatchCentre matchId={id} />;
}
