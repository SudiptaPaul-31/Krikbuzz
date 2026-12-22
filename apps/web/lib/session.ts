'use client';
// The signed-in fan (API §2.4): a 24 h JWT and the user, kept in localStorage and shared by every
// component through one tiny store. There are no refresh tokens; a 401 signs the fan out.
import { useSyncExternalStore } from 'react';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface Session {
  token: string;
  user: SessionUser;
}

const KEY = 'krikbuzz:session';
const listeners = new Set<() => void>();
let cached: Session | null | undefined;

function read(): Session | null {
  if (cached !== undefined) return cached;
  try {
    const raw = window.localStorage.getItem(KEY);
    cached = raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    cached = null;
  }
  return cached;
}

function emit() {
  for (const l of listeners) l();
}

export function setSession(session: Session | null): void {
  cached = session;
  try {
    if (session) window.localStorage.setItem(KEY, JSON.stringify(session));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Private mode: the session lasts for this page only.
  }
  emit();
}

export const signOut = () => setSession(null);

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cached = undefined;
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The current session; null when signed out (and during server rendering). */
export function useSession(): Session | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
