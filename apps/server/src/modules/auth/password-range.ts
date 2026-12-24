// Breached-password warning (AUTHENTICATION.md §4.4): a proxy for the free Pwned Passwords range
// API. The browser hashes the password with SHA-1 and sends only the first 5 hex characters; it
// gets back every breached suffix in that range (with padding, so the response size says nothing)
// and looks for its own. Neither this server nor the service ever sees the password or its full
// hash. A warning only: the password rules stay 8–128 characters.
export interface PasswordRange {
  /** `SUFFIX:COUNT` lines, or null when the service can't be reached in time. */
  lookup(prefix: string): Promise<string | null>;
}

const RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const CACHE_MAX = 500;
const CACHE_MS = 6 * 60 * 60 * 1000;

export function createPasswordRange(d: { fetch?: typeof fetch; now?: () => number } = {}) {
  const doFetch = d.fetch ?? fetch;
  const now = d.now ?? Date.now;
  const cache = new Map<string, { body: string; at: number }>();
  const range: PasswordRange = {
    async lookup(prefix) {
      const hit = cache.get(prefix);
      if (hit && now() - hit.at < CACHE_MS) return hit.body;
      try {
        const res = await doFetch(`${RANGE_URL}${prefix}`, {
          headers: { 'Add-Padding': 'true', 'User-Agent': 'krikbuzz-live' },
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) return null;
        const body = await res.text();
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
        cache.set(prefix, { body, at: now() });
        return body;
      } catch {
        return null;
      }
    },
  };
  return range;
}
