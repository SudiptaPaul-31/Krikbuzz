import { MatchList } from '@/components/match/MatchList';
import { PageShell } from '@/components/ui/PageShell';

export default function HomePage() {
  return (
    <PageShell title="Matches">
      <MatchList />
    </PageShell>
  );
}
