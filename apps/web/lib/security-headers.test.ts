import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, otherSecurityHeaders } from './security-headers';

const directives = (csp: string) =>
  Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));

describe('content security policy', () => {
  it('allows only our own scripts plus the nonce, and no eval, in production', () => {
    const d = directives(contentSecurityPolicy({ nonce: 'abc', dev: false, insecureLocal: false }));
    expect(d['script-src']).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'"]);
    expect(d['connect-src']).toEqual(["'self'", 'wss:']);
    expect(d['frame-ancestors']).toEqual(["'none'"]);
    expect(d['object-src']).toEqual(["'none'"]);
    expect(d['upgrade-insecure-requests']).toEqual([]);
  });

  it('adds eval for next dev, and ws: for a plain-http local run', () => {
    const d = directives(contentSecurityPolicy({ nonce: 'n', dev: true, insecureLocal: true }));
    expect(d['script-src']).toContain("'unsafe-eval'");
    expect(d['connect-src']).toContain('ws:');
    expect(d['upgrade-insecure-requests']).toBeUndefined();
  });
});

describe('other headers', () => {
  it('sends HSTS only over https, and keeps the mic for this site only', () => {
    expect(otherSecurityHeaders({ https: true })['Strict-Transport-Security']).toMatch(/max-age=/);
    const plain = otherSecurityHeaders({ https: false });
    expect(plain['Strict-Transport-Security']).toBeUndefined();
    expect(plain['Permissions-Policy']).toContain('microphone=(self)');
    expect(plain['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
  });
});
