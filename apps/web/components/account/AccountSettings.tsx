'use client';
// Account self-service (AUTHENTICATION.md §8.2, API §4.2 version 1.1): display name, password,
// sign out everywhere, delete account. Forms follow DESIGN.md Forms: labels above 48px inputs,
// errors under their field, one status line per section read out politely.
// TEXT_LIMITS, not the schema module's constants: that module would pull zod into the page.
import { TEXT_LIMITS } from '@krikbuzz/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, type ApiError } from '@/lib/api';
import { setSession, signOut, useSession, type Session } from '@/lib/session';

const inputClass =
  'h-12 w-full rounded-control border border-hairline bg-surface-2 px-3 text-ink focus:border-accent focus:outline-none';
const primary =
  'type-title h-12 rounded-control bg-accent px-5 font-semibold text-on-accent hover:brightness-95 active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted';
const secondary =
  'type-title h-12 rounded-control border border-hairline px-5 text-ink hover:bg-surface-2 active:scale-[0.98] disabled:text-muted';
const danger =
  'type-title h-12 rounded-control border border-wicket px-5 text-ink hover:bg-surface-2 active:scale-[0.98] disabled:text-muted';

type Errors = Record<string, string>;

/** Field errors from a 400, or one form-level line for everything else. */
function errorsOf(r: ApiError): Errors {
  if (r.code === 'VALIDATION_FAILED') {
    const fields = (r.details.fields ?? {}) as Errors;
    return Object.keys(fields).length ? fields : { form: r.message };
  }
  if (r.code === 'RATE_LIMITED') {
    return { form: `Too many attempts. Try again in ${r.retryAfter ?? 60} s.` };
  }
  return { form: r.message };
}

function Field(props: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  input: React.InputHTMLAttributes<HTMLInputElement>;
}) {
  const describedBy = props.error
    ? `${props.id}-error`
    : props.hint
      ? `${props.id}-hint`
      : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="type-small text-ink">
        {props.label}
      </label>
      <input
        id={props.id}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy}
        className={inputClass}
        required
        {...props.input}
      />
      {props.error ? (
        <p id={`${props.id}-error`} className="type-small border-l-2 border-wicket pl-2">
          {props.error}
        </p>
      ) : props.hint ? (
        <p id={`${props.id}-hint`} className="type-small text-muted">
          {props.hint}
        </p>
      ) : null}
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-hairline pt-5 first:border-t-0 first:pt-0"
    >
      <h2 id={id} className="type-title">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Status({ errors, ok }: { errors: Errors; ok: string | null }) {
  if (errors.form) {
    return (
      <p role="alert" className="type-small border-l-2 border-wicket pl-2">
        {errors.form}
      </p>
    );
  }
  return (
    <p className="type-small text-muted" aria-live="polite">
      {ok}
    </p>
  );
}

function NameForm({ session }: { session: Session }) {
  const [name, setName] = useState(session.user.name);
  const [errors, setErrors] = useState<Errors>({});
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setOk(null);
    const r = await api<{ user: Session['user'] }>('/api/auth/me', {
      method: 'PATCH',
      token: session.token,
      body: { name },
    });
    setBusy(false);
    if (r.ok) {
      setSession({ token: session.token, user: r.data.user });
      setName(r.data.user.name);
      setOk('Name saved.');
    } else if (r.status === 401) signOut();
    else setErrors(errorsOf(r));
  };

  return (
    <Section id="account-name" title="Display name">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <Field
          id="name"
          label="Shown on the leaderboard and in chat"
          error={errors.name}
          value={name}
          onChange={setName}
          input={{ autoComplete: 'nickname', maxLength: TEXT_LIMITS.NAME_MAX }}
        />
        <button type="submit" disabled={busy} className={secondary}>
          {busy ? 'Saving…' : 'Save name'}
        </button>
        <Status errors={errors} ok={ok} />
      </form>
    </Section>
  );
}

function PasswordForm({ session }: { session: Session }) {
  const [values, setValues] = useState({ currentPassword: '', newPassword: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setOk(null);
    const r = await api<Session>('/api/auth/password', {
      method: 'POST',
      token: session.token,
      body: values,
    });
    setBusy(false);
    if (r.ok) {
      // The old token is now invalid; this device carries on with the new one.
      setSession({ token: r.data.token, user: r.data.user });
      setValues({ currentPassword: '', newPassword: '' });
      setOk('Password changed. Other devices have been signed out.');
    } else if (r.code === 'INVALID_CREDENTIALS') {
      setErrors({ currentPassword: 'That password is incorrect.' });
    } else if (r.status === 401) signOut();
    else setErrors(errorsOf(r));
  };

  return (
    <Section id="account-password" title="Password">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <Field
          id="current-password"
          label="Current password"
          error={errors.currentPassword}
          value={values.currentPassword}
          onChange={(v) => setValues((s) => ({ ...s, currentPassword: v }))}
          input={{ type: 'password', autoComplete: 'current-password' }}
        />
        <Field
          id="new-password"
          label="New password"
          error={errors.newPassword}
          hint={`At least ${TEXT_LIMITS.PASSWORD_MIN} characters. Other devices will be signed out.`}
          value={values.newPassword}
          onChange={(v) => setValues((s) => ({ ...s, newPassword: v }))}
          input={{
            type: 'password',
            autoComplete: 'new-password',
            minLength: TEXT_LIMITS.PASSWORD_MIN,
          }}
        />
        <button type="submit" disabled={busy} className={secondary}>
          {busy ? 'Changing…' : 'Change password'}
        </button>
        <Status errors={errors} ok={ok} />
      </form>
    </Section>
  );
}

function SignOutEverywhere({ session }: { session: Session }) {
  const router = useRouter();
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!window.confirm('Sign out on every device, including this one?')) return;
    setBusy(true);
    setErrors({});
    const r = await api<null>('/api/auth/logout-all', { method: 'POST', token: session.token });
    setBusy(false);
    if (r.ok || r.status === 401) {
      signOut();
      router.push('/login');
    } else setErrors(errorsOf(r));
  };

  return (
    <Section id="account-everywhere" title="Sign out everywhere">
      <p className="type-small text-muted">
        Use this if you signed in on a device you no longer have. Every device is signed out, this
        one included.
      </p>
      <button type="button" disabled={busy} className={secondary} onClick={() => void run()}>
        {busy ? 'Signing out…' : 'Sign out everywhere'}
      </button>
      <Status errors={errors} ok={null} />
    </Section>
  );
}

function DeleteAccount({ session }: { session: Session }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!window.confirm('Delete your account? This cannot be undone.')) return;
    setBusy(true);
    setErrors({});
    const r = await api<null>('/api/auth/me', {
      method: 'DELETE',
      token: session.token,
      body: { password },
    });
    setBusy(false);
    if (r.ok) {
      signOut();
      router.push('/');
    } else if (r.code === 'INVALID_CREDENTIALS') {
      setErrors({ password: 'That password is incorrect.' });
    } else if (r.status === 401) signOut();
    else setErrors(errorsOf(r));
  };

  return (
    <Section id="account-delete" title="Delete account">
      <p className="type-small text-muted">
        Removes your account, predictions and points, and wicket alerts. Your chat messages stay,
        shown as from &ldquo;Deleted fan&rdquo;.
      </p>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <Field
          id="delete-password"
          label="Your password"
          error={errors.password}
          value={password}
          onChange={setPassword}
          input={{ type: 'password', autoComplete: 'current-password' }}
        />
        <button type="submit" disabled={busy} className={danger}>
          {busy ? 'Deleting…' : 'Delete my account'}
        </button>
        <Status errors={errors} ok={null} />
      </form>
    </Section>
  );
}

export function AccountSettings() {
  const session = useSession();
  if (!session) {
    return (
      <p>
        <Link href="/login?next=%2Faccount" className="text-ink underline">
          Sign in
        </Link>{' '}
        to manage your account.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <p className="type-small text-muted">Signed in as {session.user.email}.</p>
      {/* Keyed by user so the forms reset if another tab signs in as someone else. */}
      <NameForm key={`name-${session.user.id}`} session={session} />
      <PasswordForm key={`pw-${session.user.id}`} session={session} />
      <SignOutEverywhere session={session} />
      <DeleteAccount key={`del-${session.user.id}`} session={session} />
      <button type="button" className={primary} onClick={signOut}>
        Sign out on this device
      </button>
    </div>
  );
}
