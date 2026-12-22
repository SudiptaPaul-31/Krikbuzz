import type { Metadata } from 'next';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Offline' };

export default function OfflinePage() {
  return (
    <PageShell title="You're offline">
      <p className="text-muted">
        The last scorecard you saw will show here when you lose connection.
      </p>
    </PageShell>
  );
}
