import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { createTokens, TOKEN_AUDIENCE, TOKEN_ISSUER } from './tokens.js';

const SECRET = 'a'.repeat(48);
const OTHER = 'b'.repeat(48);
const USER = { id: '0190d6f2-7c3a-7b4e-9f00-000000000001', role: 'fan' as const, tokenVersion: 3 };
const tokens = createTokens({ secret: SECRET, ttlSeconds: 86_400 });

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const claims = (extra: object = {}) => ({
  sub: USER.id,
  role: 'fan',
  ver: 3,
  iss: TOKEN_ISSUER,
  aud: TOKEN_AUDIENCE,
  iat: now(),
  exp: now() + 3600,
  ...extra,
});

describe('tokens', () => {
  it('signs HS256 with sub, role, ver, iat, exp (24 h), iss and aud', () => {
    const token = tokens.sign(USER);
    const header = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString());
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    const c = tokens.verify(token);
    expect(c).toMatchObject({ sub: USER.id, role: 'fan', ver: 3 });
    expect(c!.exp - c!.iat).toBe(86_400);
    expect(jwt.decode(token)).toMatchObject({ iss: 'krikbuzz', aud: 'krikbuzz-api' });
  });

  it('rejects a token signed with another secret', () => {
    expect(tokens.verify(jwt.sign(claims(), OTHER, { algorithm: 'HS256' }))).toBeNull();
  });

  it('rejects alg "none"', () => {
    expect(tokens.verify(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims())}.`)).toBeNull();
  });

  it('rejects other algorithms, even with the right secret', () => {
    expect(tokens.verify(jwt.sign(claims(), SECRET, { algorithm: 'HS512' }))).toBeNull();
  });

  it('rejects a wrong issuer or audience', () => {
    expect(tokens.verify(jwt.sign(claims({ iss: 'evil' }), SECRET))).toBeNull();
    expect(tokens.verify(jwt.sign(claims({ aud: 'other' }), SECRET))).toBeNull();
  });

  it('allows 30 s of clock skew, not more', () => {
    expect(tokens.verify(jwt.sign(claims({ exp: now() - 10 }), SECRET))).not.toBeNull();
    expect(tokens.verify(jwt.sign(claims({ exp: now() - 60 }), SECRET))).toBeNull();
  });

  it('rejects tokens missing ver, a valid role or sub', () => {
    expect(tokens.verify(jwt.sign(claims({ ver: undefined }), SECRET))).toBeNull();
    expect(tokens.verify(jwt.sign(claims({ ver: '3' }), SECRET))).toBeNull();
    expect(tokens.verify(jwt.sign(claims({ role: 'root' }), SECRET))).toBeNull();
    expect(tokens.verify(jwt.sign(claims({ sub: undefined }), SECRET))).toBeNull();
  });

  it('rejects garbage without throwing', () => {
    expect(tokens.verify('not-a-token')).toBeNull();
    expect(tokens.verify('')).toBeNull();
  });

  it('accepts the previous secret only when configured, and never signs with it', () => {
    const old = createTokens({ secret: OTHER, ttlSeconds: 60 }).sign(USER);
    expect(tokens.verify(old)).toBeNull();
    const rotating = createTokens({ secret: SECRET, previousSecret: OTHER, ttlSeconds: 60 });
    expect(rotating.verify(old)).not.toBeNull();
    expect(
      createTokens({ secret: SECRET, ttlSeconds: 60 }).verify(rotating.sign(USER)),
    ).not.toBeNull();
  });
});
