'use client';
// One password input for every form (DESIGN.md Forms): label above, Show/Hide, a Caps Lock note,
// the error under the field. New passwords also get a strength bar and, once typed, a breach
// warning (AUTHENTICATION.md §4.4): advice only, never a block.
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { breachCount } from '@/lib/breach-check';
import { passwordStrength, STRENGTH_LABELS, type Strength } from '@/lib/password-strength';
import { Icon } from '../ui/Icon';

const inputClass =
  'h-12 w-full rounded-control border border-hairline bg-surface-2 px-3 text-ink focus:border-accent focus:outline-none';

const BAR_COLOUR: Record<Strength, string> = {
  0: 'bg-hairline',
  1: 'bg-wicket',
  2: 'bg-six',
  3: 'bg-accent',
  4: 'bg-four',
};

export function PasswordField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error: string | undefined;
  /** A new password: strength bar, breach warning, `new-password` autofill. */
  isNew?: boolean;
  hint?: string | undefined;
}) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [breached, setBreached] = useState<number | null>(null);
  const meterId = useId();

  // Checks a moment after typing stops, and only passwords long enough to be accepted.
  useEffect(() => {
    setBreached(null);
    if (!props.isNew || props.value.length < 8) return;
    let live = true;
    const timer = setTimeout(() => {
      void breachCount(props.value).then((n) => {
        if (live) setBreached(n);
      });
    }, 600);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [props.isNew, props.value]);

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState('CapsLock'));
  const strength = props.isNew && props.value ? passwordStrength(props.value) : null;
  const describedBy =
    [
      props.error ? `${props.id}-error` : props.hint ? `${props.id}-hint` : null,
      strength !== null ? meterId : null,
      breached ? `${props.id}-breach` : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={props.id} className="type-small text-ink">
          {props.label}
        </label>
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-controls={props.id}
          aria-pressed={show}
          className="type-small flex h-11 items-center gap-1.5 px-1 text-muted hover:text-ink hover:underline"
        >
          <Icon name={show ? 'hide' : 'show'} size={16} />
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      <input
        id={props.id}
        name={props.id}
        type={show ? 'text' : 'password'}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={onKey}
        onKeyUp={onKey}
        onBlur={() => setCaps(false)}
        autoComplete={props.isNew ? 'new-password' : 'current-password'}
        minLength={props.isNew ? 8 : undefined}
        maxLength={128}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy}
        className={inputClass}
        required
      />
      {strength !== null ? (
        <div id={meterId} className="flex items-center gap-3">
          <div className="flex flex-1 gap-1" aria-hidden="true">
            {[1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className={`h-1 flex-1 rounded-full transition-colors ${
                  strength >= i ? BAR_COLOUR[strength] : 'bg-hairline'
                }`}
              />
            ))}
          </div>
          <span className="type-small text-muted">
            <span className="sr-only">Strength: </span>
            {STRENGTH_LABELS[strength]}
          </span>
        </div>
      ) : null}
      {caps ? <p className="type-small text-muted">Caps Lock is on.</p> : null}
      {props.error ? (
        <p id={`${props.id}-error`} className="type-small border-l-2 border-wicket pl-2">
          {props.error}
        </p>
      ) : props.hint ? (
        <p id={`${props.id}-hint`} className="type-small text-muted">
          {props.hint}
        </p>
      ) : null}
      {breached ? (
        <p
          id={`${props.id}-breach`}
          role="status"
          className="type-small border-l-2 border-six pl-2"
          data-breach-warning
        >
          This password has appeared in {breached.toLocaleString('en-IN')} known data{' '}
          {breached === 1 ? 'breach' : 'breaches'}. Choose one you haven&rsquo;t used elsewhere.
        </p>
      ) : null}
    </div>
  );
}
