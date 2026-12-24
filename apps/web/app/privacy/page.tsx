import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PageShell } from '@/components/ui/PageShell';

// The privacy page (AUTHENTICATION.md §18.1): Google's consent screen links here, and it says
// plainly what the app keeps. Keep it in step with DATABASE.md when stored data changes.

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Krikbuzz Live stores about you, why, and how to delete it.',
};

const UPDATED = '24 December 2026';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="type-title">{title}</h2>
      {children}
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <PageShell title="Privacy" back>
      <p className="text-muted">Last updated {UPDATED}.</p>
      <p>
        Krikbuzz Live is a fan project: a simulated cricket match you can follow, predict and chat
        about. It keeps as little about you as it can, and nothing is sold, shared for advertising
        or used to track you across other sites.
      </p>

      <Section title="What we store">
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>Your email address and display name, to run your account.</li>
          <li>
            A one-way hash of your password, never the password itself. Accounts made with Google
            have no password; we store Google’s account number for you so you can sign in again.
          </li>
          <li>
            If you turn on two-step sign-in: your authenticator key, encrypted, and one-way hashes
            of your recovery codes.
          </li>
          <li>Your over predictions and points, shown on the leaderboard under your name.</li>
          <li>Chat messages you post, shown to everyone watching the match.</li>
          <li>If you turn on wicket alerts: the push address your browser gives us.</li>
        </ul>
      </Section>

      <Section title="Signing in with Google">
        <p>
          We ask Google only for your name, email address and whether Google has verified that
          email. We don’t get your password or anything else in your Google account, and we don’t
          post anything on your behalf.
        </p>
      </Section>

      <Section title="Other services">
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>The site and its database run on Railway.</li>
          <li>
            When you choose a new password, your browser checks it against Have I Been Pwned’s list
            of leaked passwords by sending only the first 5 characters of its hash. The password
            never leaves your device.
          </li>
          <li>
            AI features, when they are switched on, send chat messages and questions (never your
            email or name) to Anthropic’s Claude to moderate chat and answer questions.
          </li>
        </ul>
      </Section>

      <Section title="In your browser">
        <p>
          Your sign-in and your theme choice are kept in your browser’s local storage. The site sets
          no advertising or analytics cookies. Sign-in with Google uses two short-lived cookies that
          are deleted once you’re signed in.
        </p>
      </Section>

      <Section title="Logs">
        <p>
          The server keeps short technical logs (which page was asked for and whether it worked) to
          fix problems. They don’t include your IP address, email, password or messages.
        </p>
      </Section>

      <Section title="Deleting your data">
        <p>
          You can delete your account any time from{' '}
          <Link href="/account" className="underline">
            Account
          </Link>
          . That removes your email, name, password, predictions, two-step sign-in and wicket
          alerts. Chat messages you posted stay, shown as from “Deleted fan”.
        </p>
      </Section>

      <Section title="Questions">
        <p>
          Open an issue on the project’s{' '}
          <a href="https://github.com/SudiptaPaul-31/Krikbuzz/issues" className="underline">
            GitHub page
          </a>
          .
        </p>
      </Section>
    </PageShell>
  );
}
