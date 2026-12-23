import type { Metadata } from 'next';
import { SavedScorecard } from '@/components/offline/SavedScorecard';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Offline' };

export default function OfflinePage() {
  return (
    <PageShell title="You're offline">
      <SavedScorecard />
    </PageShell>
  );
}
