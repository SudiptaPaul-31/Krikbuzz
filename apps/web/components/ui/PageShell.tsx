import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { Logo } from './Logo';

interface PageShellProps {
  title: string;
  /** Sub-pages (login, signup, admin) get a back link to the match list. */
  back?: boolean;
  children?: ReactNode;
}

/** Phone-first column: 16px side padding, 24px from 600px, 560px max (DESIGN.md Layout). */
export function PageShell({ title, back = false, children }: PageShellProps) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col px-4 pb-[env(safe-area-inset-bottom)] sm:px-6">
      <header className="flex h-14 items-center gap-2 border-b border-hairline">
        {back ? (
          <Link
            href="/"
            aria-label="Back to matches"
            className="-ml-3 grid size-11 place-items-center rounded-control text-muted hover:text-ink"
          >
            <Icon name="back" />
          </Link>
        ) : null}
        <span className="type-label flex items-center gap-2 text-muted">
          <Logo size={20} />
          Krikbuzz Live
        </span>
      </header>
      <main id="main" className="flex flex-1 flex-col gap-4 py-6">
        <h1 className="type-display">{title}</h1>
        {children}
      </main>
    </div>
  );
}
