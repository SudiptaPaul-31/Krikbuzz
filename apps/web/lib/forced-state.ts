'use client';
// `?state=loading|empty|error` on any page forces every panel into that state (DESIGN.md states
// table), so each of the 18 cells can be looked at without breaking the server. It changes only
// what this browser shows: requests still go out and nothing is sent anywhere.
import { useSyncExternalStore } from 'react';

export type ForcedState = 'loading' | 'empty' | 'error';

const STATES: readonly string[] = ['loading', 'empty', 'error'];

/** Parses the query string; anything else means "show the real state". */
export function parseForcedState(search: string): ForcedState | null {
  const value = new URLSearchParams(search).get('state');
  return value !== null && STATES.includes(value) ? (value as ForcedState) : null;
}

const noop = () => () => {};

export function useForcedState(): ForcedState | null {
  return useSyncExternalStore(
    noop,
    () => parseForcedState(window.location.search),
    () => null,
  );
}
