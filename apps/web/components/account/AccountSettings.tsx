'use client';
// Account self-service (AUTHENTICATION.md §8.2, §18, §19; API §4.2): display name, password,
// two-step sign-in, sign out everywhere, delete account. Google-only accounts have no password,
// so they see neither the password nor the two-step forms, and confirm deletion with their email.
// Forms follow DESIGN.md Forms: labels above 48px inputs, errors under their field, one status
// line per section read out politely.
// TEXT_LIMITS, not the schema module's constants: that module would pull zod into the page.
import { TEXT_LIMITS } from '@krikbuzz/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { QrCode } from '@/components/account/QrCode';
import { PasswordField } from '@/components/auth/PasswordField';
import { Icon, type IconName } from '@/components/ui/Icon';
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

interface Security {
  hasPassword: boolean;
  google: boolean;
  twoFactor: { enabled: boolean; recoveryCodesLeft: number };
}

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
  hint?: string | undefined;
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

function Section({
  id,
  title,
  icon,
  children,
}: {
  id: string;
  title: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-hairline pt-5 first:border-t-0 first:pt-0"
    >
      <h2 id={id} className="type-title flex items-center gap-2">
        <Icon name={icon} className="text-muted" />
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
    <Section id="account-name" title="Display name" icon="user">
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
    <Section id="account-password" title="Password" icon="password">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <PasswordField
          id="current-password"
          label="Current password"
          error={errors.currentPassword}
          value={values.currentPassword}
          onChange={(v) => setValues((s) => ({ ...s, currentPassword: v }))}
        />
        <PasswordField
          id="new-password"
          label="New password"
          error={errors.newPassword}
          hint={`At least ${TEXT_LIMITS.PASSWORD_MIN} characters. Other devices will be signed out.`}
          value={values.newPassword}
          onChange={(v) => setValues((s) => ({ ...s, newPassword: v }))}
          isNew
        />
        <button type="submit" disabled={busy} className={secondary}>
          {busy ? 'Changing…' : 'Change password'}
        </button>
        <Status errors={errors} ok={ok} />
      </form>
    </Section>
  );
}

type TwoStep =
  | { step: 'idle' }
  | { step: 'password' }
  | { step: 'scan'; secret: string; otpauthUri: string }
  | { step: 'codes'; recoveryCodes: string[] };

function TwoFactor({
  session,
  security,
  reload,
}: {
  session: Session;
  security: Security;
  reload: () => void;
}) {
  const [state, setState] = useState<TwoStep>({ step: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const on = security.twoFactor.enabled;

  const call = async <T,>(path: string, body: unknown) => {
    setBusy(true);
    setErrors({});
    setOk(null);
    const r = await api<T>(path, { method: 'POST', token: session.token, body });
    setBusy(false);
    if (!r.ok && r.status === 401 && r.code === 'UNAUTHORIZED') signOut();
    return r;
  };
  const wrong = (r: ApiError): Errors =>
    r.code === 'INVALID_CREDENTIALS'
      ? { password: 'That password is incorrect.' }
      : r.code === 'INVALID_TWO_FACTOR_CODE'
        ? { code: r.message }
        : errorsOf(r);

  const start = async (e: FormEvent) => {
    e.preventDefault();
    const r = await call<{ secret: string; otpauthUri: string }>('/api/auth/2fa/setup', {
      password,
    });
    if (r.ok) {
      setPassword('');
      setCode('');
      setState({ step: 'scan', ...r.data });
    } else setErrors(wrong(r));
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    const r = await call<{ recoveryCodes: string[] }>('/api/auth/2fa/enable', { code });
    if (r.ok) {
      setCode('');
      setState({ step: 'codes', recoveryCodes: r.data.recoveryCodes });
    } else setErrors(wrong(r));
  };

  const turnOff = async (e: FormEvent) => {
    e.preventDefault();
    const r = await call<null>('/api/auth/2fa/disable', { password, code });
    if (r.ok) {
      setPassword('');
      setCode('');
      setOk('Two-step sign-in is off.');
      reload();
    } else setErrors(wrong(r));
  };

  const codeField = (label: string, allowRecovery: boolean) => (
    <Field
      id="two-step-code"
      label={label}
      error={errors.code}
      hint={allowRecovery ? 'Or one of your recovery codes.' : undefined}
      value={code}
      onChange={setCode}
      input={{
        inputMode: allowRecovery ? 'text' : 'numeric',
        autoComplete: 'one-time-code',
        autoCapitalize: 'none',
        spellCheck: false,
        maxLength: allowRecovery ? 9 : 6,
      }}
    />
  );

  if (state.step === 'codes') {
    const text = state.recoveryCodes.join('\n');
    return (
      <Section id="account-two-step" title="Two-step sign-in" icon="twoStep">
        <p>Two-step sign-in is on. Save these recovery codes somewhere safe.</p>
        <p className="type-small text-muted">
          Each one signs you in once if you lose your phone. They won&rsquo;t be shown again.
        </p>
        <ul
          aria-label="Recovery codes"
          className="grid grid-cols-2 gap-2 rounded-control bg-surface-2 p-3 font-mono tabular-nums"
        >
          {state.recoveryCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className={`${secondary} inline-flex items-center gap-2`}
            onClick={() =>
              void navigator.clipboard?.writeText(text).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            <Icon name={copied ? 'check' : 'copy'} />
            {copied ? 'Copied' : 'Copy codes'}
          </button>
          <a
            className={`${secondary} inline-flex items-center gap-2`}
            href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Krikbuzz Live recovery codes for ${session.user.email}\n\n${text}\n`)}`}
            download="krikbuzz-recovery-codes.txt"
          >
            <Icon name="download" />
            Download
          </a>
        </div>
        <button
          type="button"
          className={primary}
          onClick={() => {
            setState({ step: 'idle' });
            reload();
          }}
        >
          I&rsquo;ve saved them
        </button>
      </Section>
    );
  }

  if (state.step === 'scan') {
    return (
      <Section id="account-two-step" title="Two-step sign-in" icon="twoStep">
        <ol className="flex list-decimal flex-col gap-3 pl-5">
          <li>
            Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator,
            1Password and others).
          </li>
        </ol>
        <QrCode text={state.otpauthUri} label="QR code for your authenticator app" />
        <details className="type-small text-muted">
          <summary className="cursor-pointer text-ink underline">Can&rsquo;t scan it?</summary>
          <p className="mt-2">Type this key into the app instead:</p>
          <p className="mt-1 font-mono text-ink break-all select-all" data-totp-secret>
            {state.secret.match(/.{1,4}/g)?.join(' ')}
          </p>
        </details>
        <form onSubmit={(e) => void confirm(e)} className="flex flex-col gap-3" noValidate>
          {codeField('2. Enter the 6-digit code it shows', false)}
          <button type="submit" disabled={busy} className={primary}>
            {busy ? 'Checking…' : 'Turn on'}
          </button>
          <button
            type="button"
            className="type-small h-11 self-start text-muted underline"
            onClick={() => setState({ step: 'idle' })}
          >
            Cancel
          </button>
          <Status errors={errors} ok={null} />
        </form>
      </Section>
    );
  }

  return (
    <Section id="account-two-step" title="Two-step sign-in" icon="twoStep">
      {on ? (
        <>
          <p>
            <span className="font-semibold">On.</span> Signing in needs a code from your
            authenticator app.
          </p>
          <p className="type-small text-muted">
            {security.twoFactor.recoveryCodesLeft} of 8 recovery codes left.
          </p>
          <form onSubmit={(e) => void turnOff(e)} className="flex flex-col gap-3" noValidate>
            <PasswordField
              id="two-step-password"
              label="Your password"
              error={errors.password}
              value={password}
              onChange={setPassword}
            />
            {codeField('Code', true)}
            <button type="submit" disabled={busy} className={danger}>
              {busy ? 'Turning off…' : 'Turn off two-step sign-in'}
            </button>
            <Status errors={errors} ok={ok} />
          </form>
        </>
      ) : state.step === 'password' ? (
        <form onSubmit={(e) => void start(e)} className="flex flex-col gap-3" noValidate>
          <p className="type-small text-muted">Confirm it&rsquo;s you to set it up.</p>
          <PasswordField
            id="two-step-password"
            label="Your password"
            error={errors.password}
            value={password}
            onChange={setPassword}
          />
          <button type="submit" disabled={busy} className={secondary}>
            {busy ? 'Checking…' : 'Continue'}
          </button>
          <Status errors={errors} ok={null} />
        </form>
      ) : (
        <>
          <p className="type-small text-muted">
            Ask for a 6-digit code from an authenticator app as well as your password, so a stolen
            password alone can&rsquo;t sign in.
            {session.user.role === 'admin' ? ' Recommended for admin accounts.' : ''}
          </p>
          <button
            type="button"
            className={secondary}
            onClick={() => {
              setErrors({});
              setState({ step: 'password' });
            }}
          >
            Set up two-step sign-in
          </button>
          <Status errors={errors} ok={ok} />
        </>
      )}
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
    <Section id="account-everywhere" title="Sign out everywhere" icon="signOut">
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

function DeleteAccount({ session, hasPassword }: { session: Session; hasPassword: boolean }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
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
      body: hasPassword ? { password } : { confirmEmail },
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
    <Section id="account-delete" title="Delete account" icon="delete">
      <p className="type-small text-muted">
        Removes your account, predictions and points, and wicket alerts. Your chat messages stay,
        shown as from &ldquo;Deleted fan&rdquo;.
      </p>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        {hasPassword ? (
          <PasswordField
            id="delete-password"
            label="Your password"
            error={errors.password}
            value={password}
            onChange={setPassword}
          />
        ) : (
          <Field
            id="delete-email"
            label={`Type ${session.user.email} to confirm`}
            error={errors.confirmEmail}
            value={confirmEmail}
            onChange={setConfirmEmail}
            input={{ type: 'email', autoComplete: 'off', inputMode: 'email' }}
          />
        )}
        <button type="submit" disabled={busy} className={danger}>
          {busy ? 'Deleting…' : 'Delete my account'}
        </button>
        <Status errors={errors} ok={null} />
      </form>
    </Section>
  );
}

function useSecurity(session: Session | null) {
  const [security, setSecurity] = useState<Security | null>(null);
  const load = useCallback(() => {
    if (!session) return;
    void api<Security>('/api/auth/security', { token: session.token }).then((r) => {
      if (r.ok) setSecurity(r.data);
      else if (r.status === 401) signOut();
    });
  }, [session]);
  useEffect(load, [load]);
  return [security, load] as const;
}

export function AccountSettings() {
  const session = useSession();
  const [security, reload] = useSecurity(session);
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
      <p className="type-small text-muted">
        Signed in as {session.user.email}
        {security?.google ? ' with Google' : ''}.
      </p>
      {/* Keyed by user so the forms reset if another tab signs in as someone else. */}
      <NameForm key={`name-${session.user.id}`} session={session} />
      {security?.hasPassword ? (
        <>
          <PasswordForm key={`pw-${session.user.id}`} session={session} />
          <TwoFactor
            key={`2fa-${session.user.id}`}
            session={session}
            security={security}
            reload={reload}
          />
        </>
      ) : security?.google ? (
        <Section id="account-google" title="Sign-in" icon="account">
          <p className="type-small text-muted">
            You sign in with Google, so there&rsquo;s no password here. Google&rsquo;s own security
            settings, two-step verification included, protect this account.
          </p>
        </Section>
      ) : null}
      <SignOutEverywhere session={session} />
      {security ? (
        <DeleteAccount
          key={`del-${session.user.id}`}
          session={session}
          hasPassword={security.hasPassword}
        />
      ) : null}
      <button type="button" className={primary} onClick={signOut}>
        Sign out on this device
      </button>
    </div>
  );
}
