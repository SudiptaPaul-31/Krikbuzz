'use client';
// Sign in and create account (DESIGN.md Forms; API §4.2): labels above 48px inputs, errors under
// the field they belong to. Signing in to an account with two-step sign-in asks for the code as a
// second step (AUTHENTICATION.md §19.5); Google sits above both forms when it is set up (§18).
// The token is kept in this browser.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GoogleButton } from '@/components/auth/GoogleButton';
import { GuestButton } from '@/components/auth/GuestButton';
import { PasswordField } from '@/components/auth/PasswordField';
import { api } from '@/lib/api';
import { nextPath } from '@/lib/next-path';
import { setSession, type Session } from '@/lib/session';

type Mode = 'login' | 'signup';
type Field = 'name' | 'email' | 'password' | 'code';

const inputClass =
  'h-12 w-full rounded-control border border-hairline bg-surface-2 px-3 text-ink focus:border-accent focus:outline-none';
const primary =
  'type-title h-12 rounded-control bg-accent px-5 font-semibold text-on-accent hover:brightness-95 active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted';

/** Messages for `/login?error=…` after the Google redirect. */
const GOOGLE_ERRORS: Record<string, string> = {
  google_cancelled: 'Google sign-in was cancelled.',
  google_failed: "Couldn't sign in with Google. Try again.",
  google_unverified: 'That Google account has no verified email.',
  google_email_taken:
    'An account with this email already uses a password. Sign in with your password below.',
};

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: '', email: '', password: '', code: '' });
  const [errors, setErrors] = useState<Partial<Record<Field | 'form', string>>>({});
  const [busy, setBusy] = useState(false);
  /** Second step: the password was right and the account wants a code. */
  const [needsCode, setNeedsCode] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [next, setNext] = useState('/');
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNext(nextPath(window.location.search));
    const error = new URLSearchParams(window.location.search).get('error');
    if (error && GOOGLE_ERRORS[error]) setErrors({ form: GOOGLE_ERRORS[error] });
  }, []);

  useEffect(() => {
    if (needsCode) codeRef.current?.focus();
  }, [needsCode, recovery]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    const body =
      mode === 'signup'
        ? { name: values.name, email: values.email, password: values.password }
        : {
            email: values.email,
            password: values.password,
            ...(needsCode ? { code: values.code } : {}),
          };
    const r = await api<Session>(`/api/auth/${mode}`, { method: 'POST', body });
    setBusy(false);
    if (r.ok) {
      setSession({ token: r.data.token, user: r.data.user });
      router.push(next);
      return;
    }
    if (r.code === 'TWO_FACTOR_REQUIRED') {
      setNeedsCode(true);
    } else if (r.code === 'INVALID_TWO_FACTOR_CODE') {
      setErrors({ code: r.message });
    } else if (r.code === 'VALIDATION_FAILED') {
      const fields = (r.details.fields ?? {}) as Partial<Record<Field, string>>;
      setErrors(Object.keys(fields).length ? fields : { form: r.message });
    } else if (r.code === 'EMAIL_TAKEN') {
      setErrors({ email: 'An account with this email already exists. Sign in instead.' });
    } else if (r.code === 'RATE_LIMITED') {
      setErrors({ form: `Too many attempts. Try again in ${r.retryAfter ?? 60} s.` });
    } else {
      setErrors({ form: r.message });
      if (r.code === 'INVALID_CREDENTIALS') setNeedsCode(false);
    }
  };

  const field = (
    name: Exclude<Field, 'password'>,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="type-small text-ink">
        {label}
      </label>
      <input
        id={name}
        name={name}
        value={values[name]}
        onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={errors[name] ? `${name}-error` : undefined}
        className={inputClass}
        required
        {...props}
      />
      {errors[name] ? (
        <p id={`${name}-error`} className="type-small border-l-2 border-wicket pl-2">
          {errors[name]}
        </p>
      ) : null}
    </div>
  );

  const formError = errors.form ? (
    <p role="alert" className="type-small border-l-2 border-wicket pl-2">
      {errors.form}
    </p>
  ) : null;

  if (needsCode) {
    return (
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <h2 className="type-title">Two-step sign-in</h2>
        <p className="type-small text-muted">
          {recovery
            ? 'Enter one of the recovery codes you saved when you turned on two-step sign-in. Each works once.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="code" className="type-small text-ink">
            {recovery ? 'Recovery code' : 'Code'}
          </label>
          <input
            ref={codeRef}
            id="code"
            name="code"
            value={values.code}
            onChange={(e) => setValues((v) => ({ ...v, code: e.target.value }))}
            inputMode={recovery ? 'text' : 'numeric'}
            autoComplete={recovery ? 'off' : 'one-time-code'}
            autoCapitalize="none"
            spellCheck={false}
            maxLength={recovery ? 9 : 6}
            placeholder={recovery ? 'xxxx-xxxx' : '123456'}
            aria-invalid={errors.code ? true : undefined}
            aria-describedby={errors.code ? 'code-error' : undefined}
            className={`${inputClass} tabular-nums tracking-widest`}
            required
          />
          {errors.code ? (
            <p id="code-error" className="type-small border-l-2 border-wicket pl-2">
              {errors.code}
            </p>
          ) : null}
        </div>
        {formError}
        <button type="submit" disabled={busy} className={primary}>
          {busy ? 'Checking…' : 'Verify and sign in'}
        </button>
        <div className="flex flex-wrap justify-between gap-3">
          <button
            type="button"
            className="type-small h-11 text-ink underline"
            onClick={() => {
              setRecovery((r) => !r);
              setValues((v) => ({ ...v, code: '' }));
              setErrors({});
            }}
          >
            {recovery ? 'Use the authenticator code' : 'Use a recovery code'}
          </button>
          <button
            type="button"
            className="type-small h-11 text-muted underline"
            onClick={() => {
              setNeedsCode(false);
              setRecovery(false);
              setValues((v) => ({ ...v, code: '' }));
              setErrors({});
            }}
          >
            Back
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <GoogleButton next={next} />
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        {mode === 'signup'
          ? field('name', 'Display name', { autoComplete: 'nickname', maxLength: 50 })
          : null}
        {field('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email' })}
        <PasswordField
          id="password"
          label="Password"
          value={values.password}
          onChange={(v) => setValues((s) => ({ ...s, password: v }))}
          error={errors.password}
          isNew={mode === 'signup'}
          hint={
            mode === 'signup'
              ? 'At least 8 characters. A short phrase is easy to remember.'
              : undefined
          }
        />
        {formError}
        <button type="submit" disabled={busy} className={primary}>
          {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
        <p className="type-small text-muted">
          {mode === 'signup' ? 'Already have an account? ' : 'New here? '}
          <Link
            href={`${mode === 'signup' ? '/login' : '/signup'}${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}`}
            className="text-ink underline"
          >
            {mode === 'signup' ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
        <p className="type-small text-muted">
          Just looking?{' '}
          <GuestButton
            variant="link"
            label="Try it as a guest"
            onSignedIn={() => router.push(next)}
          />
          , no email needed.
        </p>
        <p className="type-small text-muted">
          <Link href="/privacy" className="underline">
            How we use your data
          </Link>
        </p>
      </form>
    </div>
  );
}
