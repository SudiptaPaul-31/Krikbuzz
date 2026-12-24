import type { Metadata } from 'next';
import { GoogleFinish } from '@/components/auth/GoogleFinish';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Signing in', robots: { index: false } };

export default function GoogleFinishPage() {
  return (
    <PageShell title="Signing in">
      <GoogleFinish />
    </PageShell>
  );
}
