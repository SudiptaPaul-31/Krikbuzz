# Krikbuzz Live — Authentication, Authorization and User Management

The complete implementation guide for who a user is (authentication), what they may do
(authorization) and how accounts are created, changed and removed (user management).

Sources of truth: [PRD.md](PRD.md) M1, §13 · [API.md](API.md) §2.4, §4.2, §4.11, §7 ·
[DATABASE.md](DATABASE.md) §4.2, §8 · [ARCHITECTURE.md](ARCHITECTURE.md) §13 ·
[DESIGN.md](DESIGN.md) Forms · [FEATURES.md](FEATURES.md) F1 · [PLAN.md](PLAN.md) 0.6, 5.7 ·
[SETUP.md](SETUP.md) §5. If this guide and those documents disagree, they win and this guide is
corrected.

---

## Contents

1. [Scope and decisions](#1-scope-and-decisions)
2. [Threat model](#2-threat-model)
3. [Identity model](#3-identity-model)
4. [Passwords](#4-passwords)
5. [Tokens](#5-tokens)
6. [Server implementation](#6-server-implementation)
7. [Authorization](#7-authorization)
8. [User management](#8-user-management)
9. [Admin provisioning](#9-admin-provisioning)
10. [Abuse protection](#10-abuse-protection)
11. [WebSocket authentication](#11-websocket-authentication)
12. [Web client](#12-web-client)
13. [Logging and audit](#13-logging-and-audit)
14. [Secrets and key rotation](#14-secrets-and-key-rotation)
15. [Testing](#15-testing)
16. [Build order and checklists](#16-build-order-and-checklists)
17. [Known limits and future work](#17-known-limits-and-future-work)
18. [Sign in with Google](#18-sign-in-with-google)
19. [Two-step sign-in](#19-two-step-sign-in)

---

## 1. Scope and decisions

### 1.1 What is graded and must never change (PRD §6, API §4.2)

| Contract | Behaviour |
|---|---|
| `POST /api/auth/signup` | 201 `{token, user}`; any `role` in the body is ignored; always creates a `fan` |
| `POST /api/auth/login` | 200 `{token, user}`; unknown email and wrong password give the **same** 401 |
| Protected routes | No or bad token → 401; wrong role → 403 (a fan on `/simulate`) |
| Admins | Only from `ADMIN_EMAILS` or the seed, never from an API call |

### 1.2 Decisions

| # | Decision | Why | Rejected alternative |
|---|---|---|---|
| D1 | Stateless JWT (HS256, 24 h) sent as `Authorization: Bearer` | The graded contract returns a token; works the same for browser, `curl` and WebSocket; one secret shared by both instances | Server sessions with cookies: needs CSRF protection and a session store, and graders' scripts expect a bearer token |
| D2 | The server **reloads the user on every authenticated request** | Role changes, deletions and "sign out everywhere" take effect at once; it is one primary-key lookup | Trusting the token's `role` claim: a demoted admin would keep power for 24 h |
| D3 | Revocation by `token_version` on the user row (`ver` claim) | Lets password change and "sign out everywhere" kill old tokens without a token blocklist | Redis denylist of token ids: more state, more failure modes |
| D4 | No refresh tokens | 24 h is short enough for a match centre; fans log in again | Refresh rotation: more code and a second credential to protect, for little gain here |
| D5 | bcrypt cost 12 on a **SHA-256 pre-hash** of the password | Removes bcrypt's 72-byte truncation and NUL-byte issues while keeping the 8–128 character contract | Plain bcrypt: two long passwords sharing a 72-byte prefix would collide |
| D6 | Roles are `fan` and `admin` only, checked on the server | PRD M1; small enough that a role check is clearer than a permission system | RBAC with permission tables: unneeded for two roles |
| D7 | No role changes through the API | Closes the mass-assignment and admin-takeover paths entirely | `PATCH /admin/users/:id {role}`: one bug away from privilege escalation |
| D8 | Token stored in `localStorage` in the browser | Survives reloads and tabs; matches the bearer contract | `httpOnly` cookie: safer against XSS theft but breaks the contract and needs CSRF defence; the XSS risk is handled by CSP and text-only rendering (§12.5) |
| D9 | No password reset by email (for now) | There is no email provider in the stack and the build week is short | Email reset links: listed as future work (§17) |
| D10 | Our own Google sign-in (OAuth code flow + PKCE), not a hosted auth service such as Clerk | The graded `signup`/`login` routes must keep returning our `{token, user}`, and roles, revocation, deletion and the WebSocket all run on our tokens; a hosted service would be a second identity system beside them, put fans' emails with a third party, and cost a dependency for features we can build in a day | Clerk/Auth0: rewires every protected route and the WS handshake, 3 days before the deadline |
| D11 | A Google account is never linked to an existing password account with the same email | Without email verification, someone could pre-register a victim's email with a password and later share the account the victim signs into with Google (account pre-hijacking) | Auto-link on matching email |
| D12 | Two-step sign-in with authenticator codes (TOTP) and 8 recovery codes, for any password account | Free, offline, no SMS or email provider; recommended on the account page for admins | SMS codes: cost money and are weaker (SIM swap) |
| D13 | Breached passwords are a warning, not a block | Graders' scripts may sign up with simple passwords; the 8–128 rule is the contract | Rejecting breached passwords |

### 1.3 Contract additions in this guide (API 1.1, all optional to graders)

`PATCH /api/auth/me`, `POST /api/auth/password`, `POST /api/auth/logout-all`,
`DELETE /api/auth/me`, `GET /api/admin/users`, `DELETE /api/admin/users/:id`, and the `ver`,
`iss`, `aud` token claims. They are additive: no existing field, route or status changes. They are
built in PLAN task 5.7, after the graded core, and are the first thing cut if time runs short.

API 1.2 adds, also optional: Sign in with Google (`GET /api/auth/providers`,
`GET /api/auth/google/start`, `GET /api/auth/google/callback`, `POST /api/auth/google/session`),
two-step sign-in (`GET /api/auth/security`, `POST /api/auth/2fa/setup|enable|disable`, an optional
`code` on login and the `TWO_FACTOR_REQUIRED` / `INVALID_TWO_FACTOR_CODE` errors), and
`GET /api/passwords/range/:prefix`. `DELETE /api/auth/me` also takes `confirmEmail` for accounts
without a password. An account without two-step sign-in logs in exactly as before.

API 1.3 adds, also optional: `POST /api/auth/guest`, a one-tap fan account (§8.5).

---

## 2. Threat model

| # | Threat | Where | Control | Section |
|---|---|---|---|---|
| T1 | Self-promotion to admin at signup (mass assignment) | Signup body | Schema strips unknown keys; insert never names `role` | §6.5 |
| T2 | Fan calls admin routes | `/simulate`, `/admin/*` | `requireRole('admin')` on the server; UI hiding is cosmetic only | §7 |
| T3 | Credential stuffing and brute force | Login | Per-IP and per-email limits, bcrypt cost 12, uniform errors | §10 |
| T4 | Account enumeration | Login, signup | Login: same message and similar timing. Signup: 409 is required by the contract, so it is rate limited instead | §6.5, §10 |
| T5 | Token theft by XSS | Browser | Strict CSP, React escaping, no `dangerouslySetInnerHTML`, 24 h expiry, "sign out everywhere" | §12.5 |
| T6 | Token forgery or algorithm confusion | Every request | HS256 only, pinned `algorithms`, `iss`/`aud` checked, ≥ 256-bit secret | §5 |
| T7 | Stale privileges after demotion or deletion | Every request | User reloaded per request; `ver` compared | §6.3 |
| T8 | Acting on another user's data (IDOR) | Predictions, push, account | User id taken only from the verified token, never from the body or path | §7.3 |
| T9 | Token leaking into logs | HTTP and WS logs | pino redaction of `authorization`, `token`, `password`; WS URLs logged without the query | §13 |
| T10 | Password leaks from the database | Backups | bcrypt hashes only; `password_hash` never selected outside the auth repo; never returned | §4 |
| T11 | Secret leakage | Repo, bundle | gitleaks in CI; `JWT_SECRET` only in the host secret store; bundle grep in CI | §14 |
| T12 | Denial of service through bcrypt | Login, signup | Rate limits before hashing; bcrypt runs off the event loop | §4.3, §10 |
| T13 | Admin account takeover | Admin email | Admin list is config; admins can't change roles or delete admins through the API; two-step sign-in recommended for admins | §9, §19 |
| T14 | Stolen or reused password | Login | Two-step sign-in (optional); breach warning when a new password is chosen | §4.4, §19 |
| T15 | Login CSRF or code interception in the Google redirect | `/auth/google/*` | `state` bound to a signed HttpOnly cookie; PKCE S256; one-use, 2-minute hand-over cookie | §18 |
| T16 | Account pre-hijacking through Google | Google sign-in | No automatic linking by email (D11) | §18.3 |
| T17 | Authenticator secrets leaking from a database dump | Backups | Secrets sealed with AES-256-GCM under a key derived from `JWT_SECRET`; recovery codes stored as SHA-256 | §19.3 |

---

## 3. Identity model

### 3.1 The `users` table (DATABASE §4.2)

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` (v7) | Token `sub` |
| `email` | `citext`, unique | Lowercased in the API too; ≤ 254 chars |
| `password_hash` | `text` | 60-char bcrypt hash (checked by a constraint) |
| `name` | `text` | 1–50 chars after trim; shown in chat and leaderboards |
| `role` | `text` | `fan` (default) or `admin` (checked by a constraint) |
| `token_version` | `integer`, default 0 | **New.** Bumped to revoke every token the user holds |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` maintained by trigger |

Migration (PLAN 5.7; harmless to add on Day 1):

```sql
ALTER TABLE users
  ADD COLUMN token_version integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT users_token_version_check CHECK (token_version >= 0);
```

### 3.2 The public `User` object (API §3.1)

```json
{ "id": "01940f6e-…", "email": "asha@example.com", "name": "Asha", "role": "fan" }
```

`password_hash`, `token_version` and timestamps never leave the server. One mapper does this:

```ts
// modules/auth/service.ts
export const toPublicUser = (u: UserRow): PublicUser =>
  ({ id: u.id, email: u.email, name: u.name, role: u.role });
```

### 3.3 Roles

| Role | Can | Cannot |
|---|---|---|
| anonymous | Read matches, balls, chat, leaderboard, summary; connect to the WebSocket | Predict, chat, ask, subscribe to push |
| `fan` | Everything anonymous can, plus predict, chat, ask, push, manage own account | Any `/admin` route, `/simulate`, see other users' emails |
| `admin` | Everything a fan can, plus simulator control, health details, list and delete fan accounts | Change anyone's role, delete another admin, read passwords or tokens |

---

## 4. Passwords

### 4.1 Policy

| Rule | Value | Source |
|---|---|---|
| Length | 8–128 characters | API §4.2 |
| Composition rules | None (no "must contain a symbol") | NIST SP 800-63B: length beats complexity rules |
| Common-password blocking | **Not enforced** in v1 | Graders' scripts often sign up with weak test passwords; a 400 there would fail the contract. Revisit after 31 Jan (§17) |
| Leading/trailing spaces | Kept (passwords are never trimmed) | Trimming would silently change the secret |
| Unicode | Normalised to NFKC before hashing | Same password typed on different keyboards matches |

### 4.2 Hashing

```ts
// modules/auth/passwords.ts
import bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';

const COST = 12;

// SHA-256 → base64 (44 ASCII chars): no 72-byte truncation, no NUL bytes reach bcrypt.
const prehash = (password: string) =>
  createHash('sha256').update(password.normalize('NFKC'), 'utf8').digest('base64');

let dummyHash: string;
export async function initPasswords() {
  dummyHash = await bcrypt.hash(prehash('timing-equaliser-not-a-password'), COST);
}

export const hashPassword = (password: string) => bcrypt.hash(prehash(password), COST);

/** Always does one bcrypt comparison, whether or not the user exists. */
export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  const ok = await bcrypt.compare(prehash(password), hash ?? dummyHash);
  return hash !== null && ok;
}

export const needsRehash = (hash: string) => bcrypt.getRounds(hash) < COST;
```

### 4.3 Operational notes

- `bcrypt` (native) hashes on the libuv thread pool, not the event loop. Set `UV_THREADPOOL_SIZE=8` in production so a burst of logins can't starve other thread-pool work.
- Cost 12 is ≈ 200–300 ms per hash on a small instance. Measure on the real host on Day 1; keep cost ≥ 12 and the login p95 under 500 ms.
- On login, if `needsRehash(hash)` is true (cost raised later), store a new hash after the successful compare.
- `password_hash` is selected only by `authRepo.findCredentialsByEmail` and `findCredentialsById`. Every other query selects explicit public columns.
- `password_hash` is null for accounts that only sign in with Google (§18). Such an account can't log in with a password, change one or turn on two-step sign-in; `verifyPassword` against null still runs the dummy compare, so timing doesn't reveal it.

### 4.4 Breached-password warning

New passwords (sign-up and change password) are checked against the free Pwned Passwords range
API with k-anonymity:

1. The browser hashes the password with SHA-1 and sends only the first 5 hex characters to `GET /api/passwords/range/:prefix`.
2. The server relays the range from `api.pwnedpasswords.com` with `Add-Padding: true` (so the response size says nothing), 3 s timeout, cached 6 h in memory, and 60 lookups a minute per address.
3. The browser looks for its own suffix. A match shows "This password has appeared in N known data breaches" under the field.

Neither the server nor the service sees the password or its full hash. It is a warning only (D13).
If the service is down the route answers 503 and the form says nothing. `PASSWORD_BREACH_CHECK=false`
turns the relay off. Alongside it, new-password fields show a strength bar (length, character
variety, common passwords, runs like `abcd`), Show/Hide, and a Caps Lock note; none of these change
what the server accepts.

---

## 5. Tokens

### 5.1 Format

| Claim | Value | Checked on verify |
|---|---|---|
| `sub` | user id | Must exist in the database |
| `role` | `fan` / `admin` at issue time | **Not trusted** for authorization (the database role is used); kept for the client and the contract |
| `ver` | `users.token_version` at issue time | Must equal the current `token_version` |
| `iss` | `krikbuzz` | Must match |
| `aud` | `krikbuzz-api` | Must match |
| `iat`, `exp` | issue time, +24 h | `exp` enforced with 30 s clock tolerance |

Header: `{"alg":"HS256","typ":"JWT"}`. Secret: `JWT_SECRET`, ≥ 32 random bytes (`openssl rand -base64 48`), validated at boot.

### 5.2 Sign and verify

```ts
// modules/auth/tokens.ts
import jwt from 'jsonwebtoken';

export interface Claims { sub: string; role: Role; ver: number; iat: number; exp: number }

export function createTokens(cfg: { secret: string; previousSecret?: string; ttlSeconds: number }) {
  const base = { issuer: 'krikbuzz', audience: 'krikbuzz-api' } as const;

  return {
    sign(user: { id: string; role: Role; tokenVersion: number }): string {
      return jwt.sign({ role: user.role, ver: user.tokenVersion }, cfg.secret, {
        ...base, algorithm: 'HS256', subject: user.id, expiresIn: cfg.ttlSeconds,
      });
    },

    /** Returns claims or null. Never throws to callers. */
    verify(token: string): Claims | null {
      for (const secret of [cfg.secret, cfg.previousSecret].filter(Boolean) as string[]) {
        try {
          const c = jwt.verify(token, secret, { ...base, algorithms: ['HS256'], clockTolerance: 30 });
          if (typeof c === 'string' || typeof c.sub !== 'string' || typeof c.ver !== 'number') return null;
          return c as Claims;
        } catch { /* try the next secret */ }
      }
      return null;
    },
  };
}
```

- `algorithms: ['HS256']` blocks `alg: none` and RS/HS confusion.
- Tokens are at most ~300 bytes; reject `Authorization` headers over 2 KB before parsing.
- Contract tests decode the token and assert `sub`, `role`, `iat`, `exp` exist (API §2.4).

### 5.3 Revocation

| Event | Effect |
|---|---|
| Password change | `token_version += 1`; the response carries a new token, so only **this** device stays signed in |
| "Sign out everywhere" | `token_version += 1`; the caller is signed out too |
| Account deleted | Row gone → every token fails the user lookup |
| Admin demoted (config) | Database role changes → next request sees `fan` |
| `JWT_SECRET` rotated without a previous secret | Every token invalid (emergency only, §14) |
| Logout on one device | Client discards the token. The token stays technically valid until `exp`; use "sign out everywhere" if the device may be compromised |

---

## 6. Server implementation

### 6.1 Module layout

```
apps/server/src/modules/auth/
├─ routes.ts          # /api/auth/*
├─ admin-routes.ts    # /api/admin/users*
├─ service.ts         # signup, login, me, updateProfile, changePassword, logoutAll, deleteAccount, admin ops
├─ repo.ts            # SQL only
├─ passwords.ts       # §4
├─ tokens.ts          # §5
└─ (toPublicUser lives in service.ts; ADMIN_EMAILS is parsed in config/env.ts)
apps/server/src/http/middleware/
├─ require-auth.ts    # authenticate + requireAuth + optionalAuth
└─ require-role.ts
packages/shared/src/schemas/auth.ts
```

### 6.2 Configuration (zod, `config/env.ts`)

```ts
JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
JWT_SECRET_PREVIOUS: z.string().min(32).optional(),
JWT_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(86_400),
ADMIN_EMAILS: z.string().default('').transform((s) =>
  new Set(s.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))),
SIGNUP_RATE_LIMIT: z.coerce.number().int().min(1).default(30),
```

The app refuses to start without a valid `JWT_SECRET`; there is no default secret, even in development.

### 6.3 Middleware

```ts
// http/middleware/require-auth.ts
declare module 'express-serve-static-core' {
  interface Request { user?: PublicUser }
}

export function createAuthMiddleware(deps: { tokens: Tokens; users: AuthRepo }) {
  async function resolve(header: string | undefined): Promise<PublicUser | null> {
    if (!header || header.length > 2048) return null;
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return null;
    const claims = deps.tokens.verify(token);
    if (!claims) return null;
    const user = await deps.users.findAuthById(claims.sub);   // id, email, name, role, token_version
    if (!user || user.tokenVersion !== claims.ver) return null;
    return toPublicUser(user);                                 // role comes from the DATABASE
  }

  return {
    requireAuth: (async (req, _res, next) => {
      const user = await resolve(req.headers.authorization);
      if (!user) throw new AppError('UNAUTHORIZED', 'Sign in to continue.');
      req.user = user;
      next();
    }) as RequestHandler,

    /** Sets req.user when a valid token is present; never rejects (leaderboard `me`). */
    optionalAuth: (async (req, _res, next) => {
      req.user = (await resolve(req.headers.authorization)) ?? undefined;
      next();
    }) as RequestHandler,

    resolve,                                                    // reused by the WebSocket upgrade
  };
}

// http/middleware/require-role.ts
export const requireRole = (role: Role): RequestHandler => (req, _res, next) => {
  if (!req.user) throw new AppError('UNAUTHORIZED', 'Sign in to continue.');
  if (req.user.role !== role) throw new AppError('FORBIDDEN', 'You don\'t have access to this.');
  next();
};
```

Every 401 response also sets `WWW-Authenticate: Bearer realm="krikbuzz"`.

### 6.4 Schemas (`packages/shared/src/schemas/auth.ts`)

```ts
const Email = z.string().trim().toLowerCase().max(254).email('Enter a valid email address.');
const Password = z.string()
  .min(8, 'Must be at least 8 characters.')
  .max(128, 'Must be at most 128 characters.');
const Name = z.string().transform(stripControlChars).pipe(
  z.string().trim().min(1, 'Enter your name.').max(50, 'Must be at most 50 characters.'));

export const SignupBody = z.object({ email: Email, password: Password, name: Name }).strip();
export const LoginBody = z.object({ email: Email, password: z.string().min(1).max(128) }).strip();
export const UpdateProfileBody = z.object({ name: Name }).strip();
export const ChangePasswordBody = z.object({ currentPassword: z.string().min(1).max(128), newPassword: Password }).strip();
export const DeleteAccountBody = z.object({ password: z.string().min(1).max(128) }).strip();

export const PublicUser = z.object({
  id: z.string().uuid(), email: z.string(), name: z.string(), role: z.enum(['fan', 'admin']),
});
export const AuthResponse = z.object({ token: z.string(), user: PublicUser });
```

`.strip()` is what makes `{"role":"admin"}` harmless: the key never reaches the service.

### 6.5 Service

```ts
// modules/auth/service.ts
export function createAuthService(d: {
  repo: AuthRepo; tokens: Tokens; adminEmails: Set<string>; log: Logger; clock: Clock;
}) {
  const issue = (u: AuthUser) => ({ token: d.tokens.sign(u), user: toPublicUser(u) });

  return {
    async signup(input: SignupBody) {
      const passwordHash = await hashPassword(input.password);
      let user: AuthUser;
      try {
        user = await d.repo.insertFan({ id: uuidv7(), email: input.email, name: input.name, passwordHash });
      } catch (err) {
        if (pgCode(err) === UNIQUE_VIOLATION) throw new AppError('EMAIL_TAKEN', 'That email is already registered.');
        throw err;
      }
      if (d.adminEmails.has(user.email)) user = await d.repo.setRole(user.id, 'admin');   // config, never input
      d.log.info({ msg: 'auth_signup', userId: user.id, role: user.role });
      return issue(user);
    },

    async login(input: LoginBody, ip: string) {
      const creds = await d.repo.findCredentialsByEmail(input.email);       // may be null
      const ok = await verifyPassword(input.password, creds?.passwordHash ?? null);
      if (!ok || !creds) {
        d.log.info({ msg: 'auth_login_failed', emailHash: hashForLog(input.email), ip });
        throw new AppError('INVALID_CREDENTIALS', 'Email or password is incorrect.');
      }
      if (needsRehash(creds.passwordHash)) await d.repo.setPasswordHash(creds.id, await hashPassword(input.password), false);
      d.log.info({ msg: 'auth_login', userId: creds.id });
      return issue(creds);
    },

    async updateProfile(userId: string, input: UpdateProfileBody) {
      return toPublicUser(await d.repo.setName(userId, input.name));
    },

    async changePassword(userId: string, input: ChangePasswordBody) {
      const creds = await d.repo.findCredentialsById(userId);
      if (!creds || !(await verifyPassword(input.currentPassword, creds.passwordHash)))
        throw new AppError('INVALID_CREDENTIALS', 'Current password is incorrect.');
      const user = await d.repo.setPasswordHash(userId, await hashPassword(input.newPassword), true); // bumps token_version
      d.log.info({ msg: 'auth_password_changed', userId });
      return issue(user);                                         // new token for this device
    },

    async logoutAll(userId: string) {
      await d.repo.bumpTokenVersion(userId);
      d.log.info({ msg: 'auth_logout_all', userId });
    },

    async deleteAccount(userId: string, password: string) {
      const creds = await d.repo.findCredentialsById(userId);
      if (!creds || !(await verifyPassword(password, creds.passwordHash)))
        throw new AppError('INVALID_CREDENTIALS', 'Password is incorrect.');
      await d.repo.deleteUser(userId);                            // §8.4
      d.log.info({ msg: 'auth_account_deleted', userId });
    },
  };
}
```

`hashForLog(email)` = first 12 hex chars of HMAC-SHA256 keyed by `JWT_SECRET`: lets you spot an
attack on one account in logs without storing the address.

### 6.6 Repository

```ts
// modules/auth/repo.ts
const PUBLIC = { id: users.id, email: users.email, name: users.name, role: users.role, tokenVersion: users.tokenVersion };

export function createAuthRepo(db: Db) {
  return {
    insertFan: (u: { id: string; email: string; name: string; passwordHash: string }) =>
      db.insert(users).values(u).returning(PUBLIC).then(one),             // no `role` column named
    findAuthById: (id: string) => db.select(PUBLIC).from(users).where(eq(users.id, id)).then(maybeOne),
    findCredentialsByEmail: (email: string) =>
      db.select({ ...PUBLIC, passwordHash: users.passwordHash }).from(users).where(eq(users.email, email)).then(maybeOne),
    findCredentialsById: (id: string) =>
      db.select({ ...PUBLIC, passwordHash: users.passwordHash }).from(users).where(eq(users.id, id)).then(maybeOne),
    setName: (id: string, name: string) =>
      db.update(users).set({ name }).where(eq(users.id, id)).returning(PUBLIC).then(one),
    setPasswordHash: (id: string, passwordHash: string, revoke: boolean) =>
      db.update(users)
        .set({ passwordHash, ...(revoke ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}) })
        .where(eq(users.id, id)).returning(PUBLIC).then(one),
    bumpTokenVersion: (id: string) =>
      db.update(users).set({ tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, id)),
    setRole: (id: string, role: Role) =>                                  // called only from config paths
      db.update(users).set({ role }).where(eq(users.id, id)).returning(PUBLIC).then(one),
    deleteUser: (id: string) => db.transaction(async (tx) => {
      await tx.update(chatMessages).set({ authorName: 'Deleted fan' }).where(eq(chatMessages.userId, id));
      await tx.delete(users).where(eq(users.id, id));                    // cascades: predictions, push
    }),
  };
}
```

### 6.7 Routes

```ts
// modules/auth/routes.ts
export function authRoutes(svc: AuthService, mw: AuthMiddleware, limits: Limits) {
  const r = Router();
  r.post('/signup', limits.signupPerIp, validate({ body: SignupBody }), async (req, res) => {
    res.status(201).json(await svc.signup(req.body));
  });
  r.post('/login', limits.loginPerIp, limits.loginPerEmail, validate({ body: LoginBody }), async (req, res) => {
    res.json(await svc.login(req.body, req.ip!));
  });
  r.get('/me', mw.requireAuth, (req, res) => { res.json({ user: req.user }); });
  r.patch('/me', mw.requireAuth, validate({ body: UpdateProfileBody }), async (req, res) => {
    res.json({ user: await svc.updateProfile(req.user!.id, req.body) });
  });
  r.post('/password', mw.requireAuth, limits.sensitivePerUser, validate({ body: ChangePasswordBody }), async (req, res) => {
    res.json(await svc.changePassword(req.user!.id, req.body));
  });
  r.post('/logout-all', mw.requireAuth, async (req, res) => {
    await svc.logoutAll(req.user!.id); res.status(204).end();
  });
  r.delete('/me', mw.requireAuth, limits.sensitivePerUser, validate({ body: DeleteAccountBody }), async (req, res) => {
    await svc.deleteAccount(req.user!.id, req.body.password); res.status(204).end();
  });
  return r;
}
```

All auth responses set `Cache-Control: no-store`.

---

## 7. Authorization

### 7.1 Rules

1. **Deny by default.** A new route is anonymous-readable only if it is a `GET` of public match data; everything else needs `requireAuth`.
2. **Authorize on the server, every time.** The Next.js `/admin` page hides itself from fans for UX only; the API is the gate.
3. **Role from the database**, never from the token or the request.
4. **Ownership from the token.** Handlers use `req.user.id`; a body or path `userId` is never accepted for a user's own resources.
5. **Admins are not superusers over people.** They control the simulator and can remove fan accounts; they cannot change roles, act as a user, or read credentials.

### 7.2 Route matrix

| Route | anon | fan | admin | Ownership rule |
|---|---|---|---|---|
| `GET /api/health` | ✓ | ✓ | ✓ | — |
| `GET /api/health/details` | token header | token header | ✓ | — |
| `POST /api/auth/signup`, `/login` | ✓ | ✓ | ✓ | — |
| `GET/PATCH/DELETE /api/auth/me`, `POST /password`, `/logout-all` | 401 | ✓ | ✓ | Self only (from token) |
| `GET /api/matches*`, `/balls`, `/chat` (read), `/summary` | ✓ | ✓ | ✓ | — |
| `GET /leaderboard` | ✓ | ✓ (+`me`) | ✓ (+`me`) | `me` = token user |
| `POST /predictions`, `GET /predictions/me` | 401 | ✓ | ✓ | Insert and read own only |
| `POST /chat`, `POST /ask` | 401 | ✓ | ✓ | Author = token user |
| `POST /simulate` | 401 | **403** | ✓ | — |
| `POST/DELETE /api/push/subscribe` | 401 | ✓ | ✓ | Delete only own endpoint (`WHERE user_id = $me`) |
| `GET /api/admin/users`, `DELETE /api/admin/users/:id` | 401 | **403** | ✓ | Target must be a fan, not self |
| `WS /ws` | ✓ | ✓ (+ personal events) | ✓ | `prediction_result` only to its owner |

Router wiring keeps admin routes impossible to forget:

```ts
app.use('/api/admin', mw.requireAuth, requireRole('admin'), adminRouter);  // whole subtree
app.use('/api/matches/:id/simulate', mw.requireAuth, requireRole('admin'), simulateRouter);
```

### 7.3 Ownership in SQL

```ts
// GET /predictions/me
repo.findMine({ userId: req.user!.id, matchId })                 // never req.query.userId
// DELETE /push/subscribe
db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, req.user!.id)))
```

A test for each user-owned route sends user B's token against user A's resource and asserts it is
untouched.

---

## 8. User management

### 8.1 Account lifecycle

```mermaid
stateDiagram-v2
  [*] --> Fan: signup
  Fan --> Admin: email in ADMIN_EMAILS (signup or seed)
  Admin --> Fan: pnpm seed:admin --demote
  Fan --> [*]: delete own account / admin deletes
  Admin --> [*]: delete own account
```

### 8.2 Self-service endpoints (API §4.2, version 1.1)

| Route | Body | Success | Errors |
|---|---|---|---|
| `PATCH /api/auth/me` | `{ name }` | 200 `{ user }` | 400, 401 |
| `POST /api/auth/password` | `{ currentPassword, newPassword }` | 200 `{ token, user }` (other devices signed out) | 400, 401 `INVALID_CREDENTIALS`, 429 |
| `POST /api/auth/logout-all` | — | 204 | 401 |
| `DELETE /api/auth/me` | `{ password }` | 204 | 400, 401 `INVALID_CREDENTIALS`, 429 |

Email change is not offered: without email verification it would let anyone claim an address, and
the email is the admin key (§9).

### 8.3 Admin endpoints (API §4.11, version 1.1)

**`GET /api/admin/users?query=&cursor=&limit=`** — admin only. Paged by `id` (UUID v7 is time
ordered), newest first, `limit` 1–100 (default 50), `query` matches email or name prefix.

```json
{
  "users": [
    { "id": "01940f6e-…", "email": "asha@example.com", "name": "Asha", "role": "fan",
      "createdAt": "2026-12-22T10:04:11.000Z" }
  ],
  "nextCursor": "01940f6d-…"
}
```

**`DELETE /api/admin/users/:id`** — admin only, 204. Refuses with 403 `FORBIDDEN` when the target is
an admin or the caller; 404 `NOT_FOUND` when it doesn't exist. Uses the same `deleteUser`
transaction (§6.6) and logs `admin_user_deleted` with both ids.

These exist for moderation (removing an abusive account). They are deliberately the only
admin powers over people.

### 8.4 What deletion removes

| Data | Effect | Defined in |
|---|---|---|
| `users` row | Deleted | DATABASE §4.2 |
| Predictions | Deleted (`ON DELETE CASCADE`); the leaderboard drops the user on its next rebuild | DATABASE §4.5, §5.4 |
| Push subscriptions | Deleted (cascade) | DATABASE §4.2 |
| Chat messages | Kept for conversation continuity, `user_id` set to NULL, `author_name` replaced by "Deleted fan" | DATABASE §4.6 |
| Tokens | Invalid immediately (user lookup fails) | §6.3 |
| Redis leaderboard | The service calls `ZREM` for the user in `lb:{match}:all` and `lb:{match}:game:{n}` after commit | ARCHITECTURE §9 |

As built (`modules/auth/{repo,service,routes}.ts`, `modules/admin/users-routes.ts`; PLAN 5.7):
- The chat update and the user delete run in one transaction; the leaderboard clean-up runs after it
  commits and only logs if Redis fails, since leaderboard reads already skip users Postgres no longer has.
- Password change and account deletion share the `rl:sensitive:user:{id}` limit, which runs before
  validation and bcrypt.
- The admin list matches email or name prefixes case-insensitively, with `%`, `_` and `\` taken
  literally; a malformed `:id` on delete is 400.
- `/account` holds the four self-service forms (DESIGN Forms); `/admin` adds the user list, with
  Delete offered only on fans other than the caller.

---

### 8.5 Guest accounts (API 1.3)

`POST /api/auth/guest` (no body) creates a fan account and returns `201 { token, user }`, like
signup. It exists so a visitor, a judge included, can try predictions, chat and Ask in one tap
from the signed-out Predict, Chat and Ask tabs or the sign-in page, without a form. A shared demo
login would not do: two people on one account collide on "one prediction per fan per over" and
share one chat limit.

- **Name:** "Guest" and a cricket word ("Guest Yorker", "Guest Cover Drive"), never a code. Names
  need not be unique, as for every account.
- **Email:** `guest-<id>@krikbuzz.invalid`. `.invalid` is reserved (RFC 2606), so nothing can ever
  be sent to it and it can never clash with a real address.
- **Password:** 32 random bytes, bcrypt-hashed and never shown, so the account lives as long as
  its 24 h token in that browser. Nothing personal is stored, so a forgotten guest holds no data.
- **Role:** always `fan`; any body is ignored (a role in it changes nothing).
- **Limits:** shares the signup budget per IP (`SIGNUP_RATE_LIMIT`, 30 a minute by default), so it
  can't be used to make accounts faster than signup can.

## 9. Admin provisioning

Admins are configuration, never data entered through the API.

| Path | When | How |
|---|---|---|
| `ADMIN_EMAILS` at signup | A listed email signs up | Service sets `admin` after the insert (§6.5) |
| `ADMIN_EMAILS` at seed | Every deploy (`preDeployCommand` runs `pnpm seed`) | `UPDATE users SET role = 'admin' WHERE email = ANY($list) AND role <> 'admin'` (promote only) |
| `pnpm seed:admin <email>` | Promote one existing user from a release shell | Same `UPDATE` for one email; requires shell access to the deployment |
| `pnpm seed:admin --demote <email>` | Remove admin | `UPDATE … SET role = 'fan', token_version = token_version + 1` |

Rules:
- Removing an email from `ADMIN_EMAILS` does **not** demote automatically (so a config typo can't lock every admin out); run `--demote`.
- Use an email you control with a strong, unique password; enable 2FA on the email account, because whoever controls it controls admin.
- Graders get the demo **fan** login only (README); never publish an admin login.

---

## 10. Abuse protection

All limits use the shared Redis sliding-window script (FEATURES F9), so they hold across both
instances, and return 429 `RATE_LIMITED` with `Retry-After` (API §7).

| Limit | Key | Window | Notes |
|---|---|---|---|
| Signup | `rl:signup:ip:{ip}` | `SIGNUP_RATE_LIMIT` / 60 s (default 30) | Contract |
| Login per IP | `rl:login:ip:{ip}` | 10 / 60 s | Contract |
| Login per account | `rl:login:email:{hashForLog(email)}` | 20 / 15 min | **New.** Slows distributed guessing on one account; high enough that a real fan never hits it |
| Password change, account delete | `rl:sensitive:user:{id}` | 5 / 15 min | **New.** Each attempt costs a bcrypt compare |

- Limits run **before** validation-heavy work and before bcrypt, so floods cost one Redis call.
- `app.set('trust proxy', <exact hop count>)` so `req.ip` is the client, not the load balancer (ARCHITECTURE §13.1). Test it on the deployed host by logging `req.ip` once.
- No hard account lockout: it would let anyone lock a fan out. The per-account limit only delays.
- If Redis is down, auth limits fall back to an in-memory per-instance limiter (stricter: half the limit) rather than failing open.

---

## 11. WebSocket authentication

- The token is optional: `wss://…/ws?matchId=demo&since=0&token=<jwt>` (API §5.1).
- The upgrade handler calls the same `resolve()` as HTTP (§6.3). Valid → the connection is tied to that user for `prediction_result`; missing or invalid → anonymous (never rejected, so graders' anonymous clients always connect).
- The token is checked **at connect time only**. A connection opened before "sign out everywhere" keeps receiving public data and the user's own results until it reconnects; the next reconnect re-checks. That exposure is limited to the user's own prediction results.
- Logs record `/ws` and `matchId`, never the query string (§13). Browsers don't send the WS URL as a `Referer`, and the token is short-lived.

---

## 12. Web client

### 12.1 Files

```
apps/web/
├─ lib/auth.ts                 # token storage, expiry check, logout
├─ lib/api.ts                  # fetch wrapper: Bearer header, 401 handling, error envelope
├─ stores/session-store.ts     # user, status
├─ components/auth/{LoginForm,SignupForm,AccountPanel,RequireAuth,AdminOnly}.tsx
└─ app/{login,signup,account,admin}/page.tsx
```

### 12.2 Token handling

```ts
// lib/auth.ts
const KEY = 'kb.token';

export function saveToken(token: string) { localStorage.setItem(KEY, token); }
export function clearToken() { localStorage.removeItem(KEY); }

export function getToken(): string | null {
  const t = localStorage.getItem(KEY);
  if (!t) return null;
  const exp = decodeExp(t);                         // base64url-decode the payload; no verification needed client-side
  if (!exp || exp * 1000 < Date.now() + 60_000) { clearToken(); return null; }
  return t;
}

// Keep tabs in sync: logging out in one tab logs out all.
window.addEventListener('storage', (e) => { if (e.key === KEY) useSession.getState().refresh(); });
```

### 12.3 API wrapper

```ts
// lib/api.ts
export async function api<T>(path: string, init: RequestInit = {}, schema?: z.ZodType<T>): Promise<T> {
  const token = getToken();
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  if (res.status === 401 && token) { clearToken(); useSession.getState().signedOut('expired'); }
  if (!res.ok) throw await ApiError.from(res);       // parses the envelope: code, message, details
  if (res.status === 204) return undefined as T;
  const body = await res.json();
  return schema ? schema.parse(body) : body;
}
```

### 12.4 Session store and guards

```ts
// stores/session-store.ts
interface Session {
  status: 'unknown' | 'signed_in' | 'signed_out';
  user: PublicUser | null;
  init(): Promise<void>;                  // token present → GET /api/auth/me; 401 → signed_out
  signIn(r: AuthResponse): void;          // saveToken + set user + reconnect WS with token
  signOut(): void;                        // clearToken + reset + reconnect WS anonymously
  signedOut(reason: 'expired'): void;     // shows "Your session ended. Sign in again."
  refresh(): Promise<void>;
}
```

- `RequireAuth` renders its children for signed-in users and otherwise a sign-in prompt in place (the Predict, Chat and Ask tabs show "Sign in to predict the next over." etc., DESIGN States), never a redirect away from the live match.
- `AdminOnly` hides admin UI from fans. The server still enforces it.
- After sign-in, return to the page the fan came from (`?next=/match/demo`), accepting only same-origin relative paths that start with `/` and not `//`.

### 12.5 XSS hardening (protects the stored token)

- CSP from ARCHITECTURE §13.1: `default-src 'self'`, `connect-src 'self' wss:`, nonce-based scripts, no `unsafe-inline` scripts, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`.
- No `dangerouslySetInnerHTML` anywhere (lint rule `react/no-danger` set to error).
- Chat, names and AI text render as plain text; links in chat are blocked at moderation.
- No third-party scripts. Fonts are self-hosted (SETUP §3.6).

### 12.6 Forms (DESIGN Forms)

- Labels above inputs; `type="email"` with `autocomplete="email"`; passwords with `autocomplete="current-password"` (login) or `"new-password"` (signup, change). Password managers must work.
- Show/hide password as a text button ("Show"), not an icon.
- Field errors from `details.fields` are linked with `aria-describedby`; a form-level error (401, 429 with the countdown) sits above the submit button.
- Submit buttons disable while pending; double submits are impossible.
- Copy: "Email or password is incorrect." · "That email is already registered. Sign in instead?" · "Too many attempts. Try again in 42 s."
- Account page: change name, change password, "Sign out on all devices", and "Delete account" behind a confirmation that asks for the password and says what is deleted (§8.4).

---

## 13. Logging and audit

| Event | Fields | Never logged |
|---|---|---|
| `auth_signup` | `userId`, `role`, `ip` | email, password |
| `auth_login` | `userId`, `ip` | token |
| `auth_login_failed` | `emailHash`, `ip` | the email itself, the password |
| `auth_password_changed`, `auth_logout_all`, `auth_account_deleted` | `userId` | passwords |
| `auth_forbidden` (403) | `userId`, `route` | — |
| `admin_action` (simulate) | `userId`, `action` | — |
| `admin_user_deleted` | `adminId`, `targetId` | target email |

pino redaction paths: `req.headers.authorization`, `req.headers.cookie`, `req.query.token`,
`*.password`, `*.currentPassword`, `*.newPassword`, `*.token`, `*.passwordHash`. HTTP logging
serialises `req.url` without the query string for `/ws`.

Watch on `/api/health/details` or the logs: `auth_login_failed` per minute and the 429 count on
login; a spike means a stuffing attempt.

---

## 14. Secrets and key rotation

| Secret | Where | Rotation |
|---|---|---|
| `JWT_SECRET` | Host secret store; `.env` locally (never committed) | Planned: set `JWT_SECRET_PREVIOUS` = old, `JWT_SECRET` = new, deploy; after 24 h remove the previous. Emergency (leak): replace without a previous, which signs everyone out |
| Database passwords | Host secret store | Per DATABASE §8 |
| Local `.env` values | Developer machine | Never reuse in production (SETUP §5.3) |

CI checks: gitleaks on every push; after `next build`, grep `.next/` for the values of
`JWT_SECRET` and `ANTHROPIC_API_KEY` and fail if found (ARCHITECTURE §13.1).

---

## 15. Testing

### 15.1 Unit

- `passwords`: hash/verify round trip; 100-character passwords differing only after byte 72 do **not** match each other; NFKC: composed and decomposed "é" match; `verifyPassword(x, null)` is false and still runs a compare.
- `tokens`: sign/verify; wrong secret, `alg: none`, `alg: HS512`, wrong `iss`/`aud`, expired beyond tolerance, missing `ver` → null; previous secret accepted only when configured.
- `admin-emails`: parsing with spaces and case.

### 15.2 Contract (Supertest, against Docker Postgres and Redis)

| Case | Expect |
|---|---|
| Signup valid | 201, exact keys `token`, `user{id,email,name,role}`; `role` = `fan` |
| Signup with `"role":"admin"` | 201, `role` = `fan`, database row `fan` |
| Signup with an `ADMIN_EMAILS` address | `role` = `admin` |
| Signup duplicate in other case | 409 `EMAIL_TAKEN` |
| Signup 7-char password, bad email, 51-char name | 400 with `details.fields` |
| Login wrong password vs unknown email | Byte-identical 401 bodies; timing difference < 100 ms over 20 runs |
| Token: missing, garbage, expired, other secret, deleted user | 401 + `WWW-Authenticate` |
| Fan on `/simulate`, `/api/admin/users` | 403 |
| Admin demoted in the database, old token | Next request treated as fan (403 on admin route) |
| Password change | Old token 401, returned token 200 |
| Logout-all | Every earlier token 401 |
| Delete account | 204; token 401; predictions and push rows gone; chat rows show "Deleted fan" |
| Admin deletes another admin or self | 403 |
| User B reads A's predictions or deletes A's push endpoint | Not possible: B sees only own data, A's row remains |
| Rate limits | 11th login/min/IP → 429 + `Retry-After`; per-email limit; limits hold across two app instances |
| Response headers | `Cache-Control: no-store` on all `/api/auth/*` |

### 15.3 WebSocket

Valid token → receives own `prediction_result`; another user's socket doesn't; invalid token →
connected anonymously; server logs contain no `token=`.

### 15.4 End to end (Playwright, 390 × 844)

Sign up → predict → reload (still signed in) → sign out (WS reconnects anonymously) → sign in;
open two tabs, sign out in one, the other updates; axe = 0 on `/login`, `/signup`, `/account`.

### 15.5 Pre-launch security checks

- [ ] `curl` signup with `role: admin` on the live URL → `fan`
- [ ] Fan token on `/simulate` on the live URL → 403
- [ ] Response headers checked (CSP, HSTS, `no-store`)
- [ ] Logs searched for `Bearer`, `token=`, `password` → nothing
- [ ] `JWT_SECRET` in production differs from local and is ≥ 32 chars
- [ ] `pnpm audit` clean for `bcrypt`, `jsonwebtoken`

---

## 16. Build order and checklists

| Step | PLAN task | Build | Done when |
|---|---|---|---|
| 1 | 0.5 | `users` table incl. `token_version`; seed promotes `ADMIN_EMAILS` | Constraint tests pass |
| 2 | 0.6 | `passwords.ts`, `tokens.ts`, unit tests | §15.1 green |
| 3 | 0.6 | Middleware, schemas, service, routes for signup/login/me | §15.2 graded rows green |
| 4 | 0.6 | Rate limits (IP + per-email) | 429 tests green across two processes |
| 5 | 1.4 | `requireRole('admin')` on `/simulate`; `/api/admin` subtree | 403 test green |
| 6 | 1.10, 4.1 | Web `auth.ts`, `api.ts`, session store, login/signup pages | E2E sign-up flow green |
| 7 | 1.7 | WS token resolution | §15.3 green |
| 8 | 5.7 | Self-service + admin user list/delete, account page | §15.2 management rows green |
| 9 | 5.6 | Security pass and §15.5 checklist | All ticked |

**Definition of done for any auth change:** the §15 tests for it pass, API.md and this file
describe it, no secret or credential appears in logs, and README is updated (AGENTS Part B).

---

## 17. Known limits and future work

| Limit | Why accepted now | Future fix |
|---|---|---|
| No password reset | No email provider in the stack | Add a transactional email provider; single-use reset tokens (random 32 bytes, stored hashed, 30 min expiry), bump `token_version` on reset |
| No email verification | Same | Verify on signup with a signed link before enabling email change |
| Token in `localStorage` | Bearer contract | Move the web app to an `httpOnly`, `SameSite=Lax` cookie with CSRF tokens, keeping bearer for API clients |
| WS token in the query string | API contract | Short-lived (60 s) single-use WS ticket from `POST /api/auth/ws-ticket` |
| Logout doesn't revoke the single token | Stateless design | Per-token denylist in Redis until `exp`, if ever needed |
| Breached passwords are only a warning | Graders' weak test passwords must still work (D13) | Block breached passwords for new accounts after the hackathon |
| Two-step sign-in is optional, also for admins | The admin browser tests sign in with a password alone | Require it for admins (`ADMIN_REQUIRE_2FA`), with the e2e admin enrolled |
| A Google account and a password account with one email stay separate | Linking safely needs a signed-in link step (D11) | "Connect Google" on the account page, while signed in with the password |
| No passkeys | Time | WebAuthn passkeys as a second factor, then as a password replacement |

---

## 18. Sign in with Google

Optional: on when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set (both or neither, checked
at boot). Without them `GET /api/auth/providers` says `{"google": false}`, the button is hidden and
the Google routes answer 404.

### 18.1 Setup (once, in Google Cloud)

1. Google Cloud console → Google Auth Platform: external, app name "Krikbuzz Live", scopes `openid`, `email`, `profile` (non-sensitive, so no review). Branding needs the home page (`https://krikbuzz.up.railway.app/`), the privacy policy (`/privacy`, which lists everything the app stores) and the authorised domain `krikbuzz.up.railway.app`; then publish it so any Google account can sign in, not only test users.
2. Credentials → Create OAuth client ID → Web application. Authorised redirect URIs: `https://krikbuzz.up.railway.app/api/auth/google/callback`, and `http://localhost:3000/api/auth/google/callback` for local work. The redirect URI is always `PUBLIC_ORIGIN` + `/api/auth/google/callback`.
3. Put the client ID and secret in the host's variables (Railway) as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The secret never goes in git, the web bundle or chat.

### 18.2 Flow (authorization code + PKCE + state)

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant G as Google
  B->>S: GET /api/auth/google/start?next=/match/demo
  S-->>B: 302 to Google + Set-Cookie kb_google_state (signed {state, verifier, next}, 10 min)
  B->>G: consent
  G-->>B: 302 /api/auth/google/callback?code&state
  B->>S: callback + kb_google_state cookie
  S->>G: POST token endpoint (code, client secret, PKCE verifier)
  G-->>S: id_token
  S-->>B: 302 /auth/google + Set-Cookie kb_google_ticket (signed {userId, next}, 2 min)
  B->>S: POST /api/auth/google/session (ticket cookie)
  S-->>B: {token, user, next}; ticket cleared
```

- Both cookies are `HttpOnly; SameSite=Lax; Path=/api/auth/google`, `Secure` when `PUBLIC_ORIGIN` is https, and HMAC-signed with `JWT_SECRET` (separate purpose strings), so any instance can read them. They hold no secret beyond the PKCE verifier, which is useless without Google's code.
- The callback refuses a missing or wrong `state` (login CSRF), and clears the state cookie whatever happens.
- The ID token comes straight from Google's token endpoint over TLS, so its claims are checked without fetching signing keys (OpenID Connect Core §3.1.3.7): issuer `accounts.google.com`, audience = our client ID, not expired, a subject, and `email_verified: true`.
- The hand-over cookie is swapped for a normal bearer token, so everything after sign-in (roles, `ver`, WebSocket, deletion) is unchanged. The token never appears in a URL.
- `next` is kept to same-site paths (`/match/demo` yes; `//host`, `/\host`, `https://…` become `/`).
- Failures go back to `/login?error=google_cancelled|google_failed|google_unverified|google_email_taken`, which the form explains.
- 20 Google requests a minute per address.

### 18.3 Accounts

- Found by Google's stable `sub` (`users.google_sub`, unique), never by email.
- A new `sub` creates a fan with no password: email lower-cased from Google, name from Google (control characters removed, 50 characters), else the email's local part. An email in `ADMIN_EMAILS` becomes admin, as with sign-up.
- If a password account already has that email, nothing is created or linked (D11): the fan is told to sign in with their password.

### 18.4 Accounts without a password

- `GET /api/auth/security` reports `hasPassword: false, google: true`.
- The account page hides the password and two-step forms (Google's own settings protect the account) and asks the fan to type their email to delete the account (`DELETE /api/auth/me` with `confirmEmail`).
- Password login, `POST /auth/password` and two-step setup answer 401 or 403.

---

## 19. Two-step sign-in

Optional, for any account with a password; the account page recommends it to admins.

### 19.1 Turning it on

1. `POST /api/auth/2fa/setup {password}` (per-user sensitive limit): a new 160-bit secret, stored sealed as *pending*, returned once with an `otpauth://` URI. The account page shows it as a QR code and as text.
2. `POST /api/auth/2fa/enable {code}`: the first code from the app proves the secret was saved. The pending secret becomes active, the code's step is recorded, and 8 recovery codes are returned once.
3. `POST /api/auth/2fa/disable {password, code}` turns it off (a recovery code works as the code).

### 19.2 Codes

RFC 6238 with the defaults every authenticator app uses: HMAC-SHA1, 30 s, 6 digits, one step of
clock drift either way, written with `node:crypto` only (tested against the RFC vectors). Each
accepted code's step is stored (`totp_last_step`) and a code from that step or earlier is refused,
so a code seen over someone's shoulder can't be replayed; the update is conditional, so two
requests with one code can't both win.

### 19.3 Storage

- `totp_secret` and `totp_pending_secret` are AES-256-GCM sealed (`v1.<iv>.<ciphertext+tag>`) with a key derived by HKDF-SHA256 from `JWT_SECRET`; `JWT_SECRET_PREVIOUS` still opens them during a rotation (§14). Re-seal by turning two-step sign-in off and on after a rotation completes.
- Recovery codes are stored as SHA-256 hashes in `totp_recovery_hashes`; each is removed atomically when used.
- A CHECK keeps `totp_secret` and `totp_enabled_at` together, and only on accounts with a password.
- Secrets and recovery codes are redacted from logs; logs record `auth_2fa_enabled`, `auth_2fa_disabled`, `auth_second_factor_failed` and `auth_recovery_code_used` with the user id only.

### 19.4 Recovery codes

8 codes like `k7mz-p3qa` from an alphabet without look-alikes (no 0/o, 1/l/i), about 41 bits each,
shown once with Copy and Download. Case, dashes and spaces don't matter. The account page shows how
many are left. Losing the phone and every code means an admin has to remove the secret in the
database (documented in DEBUGGING.md).

### 19.5 Login

`POST /api/auth/login` checks the password first; a wrong password is still the uniform
`INVALID_CREDENTIALS`. With two-step sign-in on and no `code`, the answer is 401
`TWO_FACTOR_REQUIRED`, and the form asks for the code (or a recovery code) and sends email,
password and code again. A wrong or reused code is 401 `INVALID_TWO_FACTOR_CODE`. Code guesses
count against the same login limits (10 a minute per address, 20 per 15 minutes per account), so
guessing a 6-digit code is impractical. Accounts without two-step sign-in log in exactly as before.

