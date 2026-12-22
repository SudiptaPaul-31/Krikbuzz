import Link from 'next/link';
import { PageShell } from '@/components/ui/PageShell';

export default function NotFound() {
  return (
    <PageShell title="Page not found">
      <p className="text-muted">That page doesn&apos;t exist.</p>
      <Link href="/" className="text-accent-ink underline underline-offset-4">
        Go to matches
      </Link>
    </PageShell>
  );
}
