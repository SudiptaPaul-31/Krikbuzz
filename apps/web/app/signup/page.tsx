import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth/AuthForm';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Create account' };

export default function SignupPage() {
  return (
    <PageShell title="Create account" back>
      <p className="text-muted">One account for predictions, chat and Ask.</p>
      <AuthForm mode="signup" />
    </PageShell>
  );
}
