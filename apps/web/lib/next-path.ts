/** Where to go after signing in: a same-site path from `?next=`, else the match list. */
export function nextPath(search: string): string {
  const next = new URLSearchParams(search).get('next');
  // Only a local path: never `//host` or `/\host`, which browsers treat as another site.
  return next && /^\/(?![/\\])/.test(next) ? next : '/';
}
