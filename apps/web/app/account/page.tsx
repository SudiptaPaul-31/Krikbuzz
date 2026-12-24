import type { Metadata } from 'next';
import { AccountSettings } from '@/components/account/AccountSettings';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Account', robots: { index: false } };

export default function AccountPage() {
  return (
    <PageShell title="Account" back>
      <AccountSettings />
    </PageShell>
  );
}
