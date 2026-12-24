// Has this password appeared in a known breach? (AUTHENTICATION.md §4.4.) The browser hashes it
// with SHA-1 and sends only the first 5 hex characters to /api/passwords/range/:prefix, which
// relays the Pwned Passwords range; the match happens here. The password and its full hash never
// leave the browser. Null means "couldn't check": the form then says nothing.
export async function breachCount(password: string): Promise<number | null> {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password));
    const hex = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    const res = await fetch(`/api/passwords/range/${hex.slice(0, 5)}`);
    if (!res.ok) return null;
    const suffix = hex.slice(5);
    for (const line of (await res.text()).split('\n')) {
      const [s, count] = line.trim().split(':');
      if (s === suffix) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}
