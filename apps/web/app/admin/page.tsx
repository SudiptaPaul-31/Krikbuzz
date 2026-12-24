import type { Metadata } from 'next';
import { SimulatorControls } from '@/components/admin/SimulatorControls';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Admin', robots: { index: false } };

export default function AdminPage() {
  return (
    <PageShell title="Admin" back>
      <p className="text-muted">Simulator controls for the demo match, and user moderation.</p>
      <SimulatorControls />
    </PageShell>
  );
}
