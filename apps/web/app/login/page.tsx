import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth/AuthForm';
import { PageShell } from '@/components/ui/PageShell';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <PageShell title="Sign in" back>
      <p className="text-muted">Sign in to predict overs, chat and ask about the match.</p>
      <AuthForm mode="login" />
    </PageShell>
  );
}
