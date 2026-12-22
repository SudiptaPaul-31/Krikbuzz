'use client';
// Sign in and create account (DESIGN.md Forms; API §4.2): labels above 48px inputs, errors under
// the field they belong to, a text show/hide for the password. The token is kept in this browser.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { nextPath } from '@/lib/next-path';
import { setSession, type Session } from '@/lib/session';

type Mode = 'login' | 'signup';
type Field = 'name' | 'email' | 'password';

const inputClass =
  'h-12 w-full rounded-control border border-hairline bg-surface-2 px-3 text-ink focus:border-accent focus:outline-none';

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Partial<Record<Field | 'form', string>>>({});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    const body = mode === 'signup' ? values : { email: values.email, password: values.password };
    const r = await api<Session>(`/api/auth/${mode}`, { method: 'POST', body });
    setBusy(false);
    if (r.ok) {
      setSession({ token: r.data.token, user: r.data.user });
      router.push(nextPath(window.location.search));
      return;
    }
    if (r.code === 'VALIDATION_FAILED') {
      const fields = (r.details.fields ?? {}) as Partial<Record<Field, string>>;
      setErrors(Object.keys(fields).length ? fields : { form: r.message });
    } else if (r.code === 'EMAIL_TAKEN') {
      setErrors({ email: 'An account with this email already exists. Sign in instead.' });
    } else if (r.code === 'RATE_LIMITED') {
      setErrors({ form: `Too many attempts. Try again in ${r.retryAfter ?? 60} s.` });
    } else {
      setErrors({ form: r.message });
    }
  };

  const field = (
    name: Field,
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

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
      {mode === 'signup'
        ? field('name', 'Display name', { autoComplete: 'nickname', maxLength: 50 })
        : null}
      {field('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email' })}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="password" className="type-small text-ink">
            Password
          </label>
          <button
            type="button"
            onClick={() => setShowPassword((s) => !s)}
            aria-controls="password"
            className="type-small h-11 px-1 text-muted hover:text-ink hover:underline"
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
        <input
          id="password"
          name="password"
          type={showPassword ? 'text' : 'password'}
          value={values.password}
          onChange={(e) => setValues((v) => ({ ...v, password: e.target.value }))}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          minLength={mode === 'signup' ? 8 : undefined}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={
            errors.password ? 'password-error' : mode === 'signup' ? 'password-hint' : undefined
          }
          className={inputClass}
          required
        />
        {errors.password ? (
          <p id="password-error" className="type-small border-l-2 border-wicket pl-2">
            {errors.password}
          </p>
        ) : mode === 'signup' ? (
          <p id="password-hint" className="type-small text-muted">
            At least 8 characters.
          </p>
        ) : null}
      </div>
      {errors.form ? (
        <p role="alert" className="type-small border-l-2 border-wicket pl-2">
          {errors.form}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="type-title h-12 rounded-control bg-accent px-5 font-semibold text-on-accent hover:brightness-95 active:scale-[0.98] disabled:bg-surface-2 disabled:text-faint"
      >
        {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}
      </button>
      <p className="type-small text-muted">
        {mode === 'signup' ? 'Already have an account? ' : 'New here? '}
        <Link href={mode === 'signup' ? '/login' : '/signup'} className="text-ink underline">
          {mode === 'signup' ? 'Sign in' : 'Create an account'}
        </Link>
      </p>
    </form>
  );
}
