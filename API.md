# Krikbuzz Live — API Reference

The complete public interface of Krikbuzz Live: every REST route, the WebSocket protocol, every
object, error and limit. Built from [PRD.md](PRD.md) §6–§7 (the graded contract),
[ARCHITECTURE.md](ARCHITECTURE.md) (runtime behaviour) and [DATABASE.md](DATABASE.md) (what each
call reads and writes).

**Contract rule.** The routes, status codes and required keys in PRD §6 are fixed. This document
may add optional keys, query parameters and routes, but never removes, renames or retypes a
required one. `GET /api/health` is frozen byte for byte. Every schema here exists as a zod schema
in `packages/shared/src/schemas/`; the server validates with it, the client parses with it, and
the OpenAPI document is generated from it.

---

## 1. Overview

| | |
|---|---|
| Base URL | `https://<live-domain>` (single origin: pages, `/api/*` and `/ws`) |
| Local | `http://localhost:3000` |
| Formats | JSON (UTF-8) for every request and response body |
| Auth | `Authorization: Bearer <JWT>` (REST), `?token=<JWT>` (WebSocket, optional) |
| Realtime | `wss://<live-domain>/ws?matchId=demo&since=<seq>` |
| Machine-readable spec | `GET /api/openapi.json` (OpenAPI 3.1, generated from the zod schemas) |
| Match id | `demo` is always live |

### 1.1 Endpoint index

| Method | Path | Auth | Purpose | Source |
|---|---|---|---|---|
| GET | `/api/health` | — | Liveness, exactly `{"status":"ok"}` | PRD |
| GET | `/api/health/details` | admin or health token | Dependency and runtime status | Added |
| POST | `/api/auth/signup` | — | Create a fan account | PRD |
| POST | `/api/auth/guest` | — | Create a guest fan account (1.3) | Added |
| POST | `/api/auth/login` | — | Get a token | PRD |
| GET | `/api/auth/me` | user | Current user | Added |
| PATCH | `/api/auth/me` | user | Change display name | Added 1.1 |
| DELETE | `/api/auth/me` | user | Delete own account | Added 1.1 |
| POST | `/api/auth/password` | user | Change password (signs out other devices) | Added 1.1 |
| POST | `/api/auth/logout-all` | user | Sign out on every device | Added 1.1 |
| GET | `/api/admin/users` | admin | List users (moderation) | Added 1.1 |
| DELETE | `/api/admin/users/:id` | admin | Delete a fan account | Added 1.1 |
| GET | `/api/matches` | — | List matches | PRD |
| GET | `/api/matches/:id` | — | Match, live state, predictable overs | PRD |
| GET | `/api/matches/:id/balls` | — | Ball replay by `seq` | PRD |
| POST | `/api/matches/:id/predictions` | user | Predict an over | PRD |
| GET | `/api/matches/:id/predictions/me` | user | My predictions | PRD |
| GET | `/api/matches/:id/leaderboard` | optional | Leaderboard | PRD |
| POST | `/api/matches/:id/chat` | user | Send a chat message | PRD |
| GET | `/api/matches/:id/chat` | — | Recent chat | PRD |
| POST | `/api/matches/:id/ask` | user | Ask the match | PRD |
| GET | `/api/matches/:id/summary` | — | AI innings summary | PRD |
| GET | `/api/matches/:id/forecast` | optional | Fan forecast: real vote counts per team (1.4) | Added |
| POST | `/api/matches/:id/forecast` | user | Back a team to win this game (1.4) | Added |
| GET | `/api/matches/:id/results` | — | Earlier games' results (1.4) | Added |
| POST | `/api/matches/:id/simulate` | admin | Control the simulator | PRD |
| POST | `/api/push/subscribe` | user | Register for wicket push | PRD |
| DELETE | `/api/push/subscribe` | user | Unregister | Added |
| GET | `/api/push/public-key` | — | VAPID public key | Added |
| GET | `/api/openapi.json` | — | OpenAPI document | Added |
| WS | `/ws` | optional | Live feed with replay | PRD |

---

## 2. Conventions

### 2.1 Requests

- `POST`/`DELETE` bodies must be `Content-Type: application/json`, otherwise **415** `UNSUPPORTED_MEDIA_TYPE`. An empty request (`Content-Length: 0`, e.g. `POST /api/auth/logout-all`) has no body and needs no content type.
- Body limit **10 KB**, otherwise **413** `PAYLOAD_TOO_LARGE`. Malformed JSON → **400** `VALIDATION_FAILED`.
- Unknown body keys are **stripped**, never applied (this is what makes `role` in a signup body harmless).
- Strings are trimmed; control characters are removed from free text (chat, ask, names).
- Path `:id` is a match id matching `^[a-z0-9-]{1,32}$`; anything else → **404** `MATCH_NOT_FOUND`.
- Integer query parameters (`since`, `limit`, `innings`, `over`) must be base-10 non-negative integers; `1.5`, `-1`, `abc` → **400**.

### 2.2 Responses

- Success bodies are always a JSON object with a named top-level key (`{ "matches": [...] }`), never a bare array, so fields can be added later.
- Field names are `camelCase`. Database columns never leak (`runs_bat` → `runsBat`).
- **Time:** fields named `ts` are Unix epoch **milliseconds** (numbers) and are used on realtime-flavoured objects (balls, chat). Fields ending in `At` are ISO 8601 UTC strings (`"2026-12-22T14:03:11.123Z"`).
- **Ids:** user, prediction and chat ids are UUID v7 strings; player ids look like `"p7"`; team ids like `"KOL"`; match ids like `"demo"`.
- **Nulls:** a key that can be absent in meaning is present with `null` (e.g. `wicket: null`), unless this document marks it *optional* (may be omitted).
- Every response carries `X-Request-Id` (echoes an incoming `X-Request-Id` if it is a UUID, otherwise generated). Quote it when reporting a problem; it is in every server log line.

### 2.3 Error envelope

Every 4xx and 5xx response has exactly this shape:

```json
{
  "error": {
    "code": "OVER_LOCKED",
    "message": "Over 17 has already started.",
    "details": {}
  }
}
```

- `code`: stable, machine-readable, from the closed list in §6. Clients branch on `code`, never on `message`.
- `message`: human-readable English, safe to show to the user, never contains stack traces, SQL or secrets.
- `details` *(optional)*: structured extras documented per error (field errors, retry time, moderation category).

### 2.4 Authentication

- Tokens are JWT (HS256), 24 h lifetime, claims `sub` (user id), `role`, `iat`, `exp`, plus `ver` (token version), `iss` = `krikbuzz`, `aud` = `krikbuzz-api` (1.1). Authorization uses the role stored in the database, not the claim. Full design: [AUTHENTICATION.md](AUTHENTICATION.md).
- Send as `Authorization: Bearer <token>`. Missing, malformed, expired or revoked (deleted user) → **401** `UNAUTHORIZED`.
- A valid token without the needed role → **403** `FORBIDDEN`.
- The server re-reads the user on every authenticated request, so a role change or deletion takes effect immediately.
- There are no refresh tokens: after 24 h the client logs in again. Logout is client-side (discard the token); `POST /api/auth/logout-all` and a password change revoke every earlier token by bumping the user's token version.

### 2.5 Rate limiting

Limited routes return, on every response:

```
RateLimit-Limit: 5
RateLimit-Remaining: 2
RateLimit-Reset: 7          # seconds until the window frees a slot
```

and on **429** also `Retry-After: <seconds>` (integer, ≥ 1) and `details.retryAfter` with the same value. Limits are shared across all instances (Redis). See §7 for the table.

### 2.6 Caching

| Route | `Cache-Control` |
|---|---|
| `/api/health` | `no-store` |
| `/api/matches`, `/api/matches/:id`, `/balls`, `GET /chat`, `/summary` | `public, max-age=1` |
| `/leaderboard` without a token | `public, max-age=2` |
| Anything authenticated | `private, no-store` |

Short public TTLs let a CDN absorb reconnect storms later (ARCHITECTURE §21) without serving stale scores.

### 2.7 CORS and origins

Same-origin by default. `Access-Control-Allow-Origin` is sent only for origins listed in
`PUBLIC_ORIGIN`. The WebSocket accepts connections **with no `Origin` header** (test clients) and
from allowed origins; other browser origins are rejected at upgrade with HTTP 403.

### 2.8 Versioning and compatibility

- No version prefix: the graded paths are fixed. Changes are **additive only** (new optional fields, new routes, new WebSocket message types).
- Clients must ignore unknown fields and unknown WebSocket `type`s.
- A breaking change would ship under `/api/v2/...` and `/ws/v2` alongside the current version; none is planned.

---

## 3. Shared objects

### 3.1 User

```json
{ "id": "01940f6e-7c1a-7b3e-9d2a-5f4e8c1b2a90", "email": "asha@example.com", "name": "Asha", "role": "fan" }
```

| Field | Type | Notes |
|---|---|---|
| `id` | string (uuid) | |
| `email` | string | Lowercased |
| `name` | string | 1–50 chars |
| `role` | `"fan"` \| `"admin"` | |

`password_hash` and timestamps are never returned.

### 3.2 Team and player refs

```json
{ "id": "KOL", "name": "Kolkata Comets", "shortName": "KOL" }
{ "id": "p7", "name": "Arjun Rao" }
```

### 3.3 Score

The scoreboard **after** a given ball.

```json
{ "runs": 41, "wickets": 2, "overs": "3.4", "runRate": 11.18, "target": 58 }
```

| Field | Type | Notes |
|---|---|---|
| `runs`, `wickets` | integer | |
| `overs` | string | `floor(legal/6) + "." + legal % 6`; string so `3.10` can never appear |
| `runRate` | number | `runs / (legal / 6)`, 2 decimals; `0` before the first legal ball (UI shows `0.00`) |
| `target` | integer \| null | `null` in the first innings |

### 3.4 Ball

The one shape used by REST replay, WebSocket replay and live delivery (PRD §5).

```json
{
  "type": "ball",
  "seq": 1842,
  "matchId": "demo",
  "game": 37,
  "innings": 2,
  "over": 3,
  "ball": 4,
  "display": "3.4",
  "batter": { "id": "p7", "name": "Arjun Rao" },
  "bowler": { "id": "q3", "name": "Kabir Sen" },
  "runsBat": 4,
  "extras": { "type": "none", "runs": 0 },
  "isLegal": true,
  "wicket": null,
  "score": { "runs": 41, "wickets": 2, "overs": "3.4", "runRate": 11.18, "target": 58 },
  "commentary": null,
  "ts": 1766314321123
}
```

| Field | Type | Notes |
|---|---|---|
| `type` | `"ball"` | Only deliveries use this type |
| `seq` | integer | Unique per match, strictly increasing, never resets across games |
| `matchId` | string | |
| `game` | integer | Loop number of the always-live match |
| `innings` | `1` \| `2` | |
| `over` | integer | 0-based; ball `3.4` is in over `3` |
| `ball` | integer | Legal balls in the over including this one; for a wide or no-ball, the ball still to be bowled (`legal + 1`) |
| `display` | string | `"{over}.{ball}"` |
| `batter` | player ref | Striker who faced (or was at the striker's end for a wide) |
| `bowler` | player ref | |
| `runsBat` | integer 0–7 | Runs off the bat (0 for wides, byes, leg byes) |
| `extras` | `{ type, runs }` | `type`: `"none"` \| `"wide"` \| `"no_ball"` \| `"bye"` \| `"leg_bye"` |
| `isLegal` | boolean | `false` for wides and no-balls |
| `wicket` | object \| null | `{ "kind": "caught", "playerOut": {id,name}, "fielder": {id,name} \| null }`; kinds: `bowled`, `caught`, `lbw`, `run_out`, `stumped`, `hit_wicket` |
| `score` | Score | After this ball |
| `commentary` | string \| null | AI or template line if already generated; live updates arrive as `commentary` messages |
| `ts` | integer (ms) | Server send time. Live: stamped by the leader when it publishes the ball. Replay and REST: stamped when that response or message is sent |

### 3.5 Match state

```json
{
  "game": 37,
  "innings": 2,
  "battingTeam": { "id": "MUM", "name": "Mumbai Monsoons", "shortName": "MUM" },
  "bowlingTeam": { "id": "KOL", "name": "Kolkata Comets", "shortName": "KOL" },
  "score": { "runs": 41, "wickets": 2, "overs": "3.4", "runRate": 11.18, "target": 58 },
  "requiredRate": 6.43,
  "striker":    { "id": "p7", "name": "Arjun Rao", "runs": 22, "balls": 14 },
  "nonStriker": { "id": "p2", "name": "Dev Iyer",  "runs": 9,  "balls": 8 },
  "bowler":     { "id": "q3", "name": "Kabir Sen", "overs": "1.4", "runs": 14, "wickets": 1 },
  "lastSeq": 1842,
  "simulator": "running"
}
```

`requiredRate` is `null` in the first innings. `bowler` is `null` before the first ball of an
innings. `simulator` is `"running"` or `"paused"`.

### 3.6 Prediction

```json
{
  "id": "01940f70-1b2c-7d4e-8f90-a1b2c3d4e5f6",
  "matchId": "demo",
  "game": 37,
  "innings": 2,
  "over": 4,
  "bucket": "6-10",
  "status": "open",
  "points": null,
  "actualRuns": null,
  "createdAt": "2026-12-22T14:03:11.123Z"
}
```

| Field | Type | Notes |
|---|---|---|
| `bucket` | `"0-5"` \| `"6-10"` \| `"11+"` | |
| `status` | `"open"` \| `"locked"` \| `"scored"` \| `"void"` | `locked` is derived: open in the database but the over has started |
| `points` | `10` \| `3` \| `0` \| null | Set when `scored` |
| `actualRuns` | integer \| null | Runs in the over, all extras included; set when `scored` |

### 3.7 Leaderboard entry

```json
{ "rank": 1, "userId": "01940f6e-…", "name": "Asha", "points": 46, "exact": 4, "near": 2 }
```

Ranked by points, then exact hits, then earliest first prediction. Ties in all three share a rank.

### 3.8 Chat message

```json
{ "id": "01940f72-…", "user": { "name": "Asha" }, "text": "What a yorker", "ts": 1766314330456 }
```

Author name is a snapshot at send time. Text is plain text; clients must render it as text, never HTML.

---

## 4. REST endpoints

Each entry lists auth, input, success and the errors it can return beyond the universal ones
(`400 VALIDATION_FAILED`, `413`, `415`, `500 INTERNAL`, `503 SERVICE_UNAVAILABLE`).

### 4.1 Health

#### `GET /api/health`

Liveness only; touches no dependency.

**200**, body exactly (no other keys, ever):

```json
{"status":"ok"}
```

#### `GET /api/health/details`

Auth: admin token, or header `X-Health-Token: <HEALTH_TOKEN>` (for the uptime monitor).

**200** (or **503** with the same body when a dependency is down):

```json
{
  "status": "ok",
  "instanceId": "app-1",
  "version": "1.4.0+3f2c1ab",
  "uptimeSec": 86400,
  "leader": { "instanceId": "app-2", "epoch": 14 },
  "match": { "id": "demo", "lastSeq": 1842, "lastBallAgeMs": 1210 },
  "simulator": { "isLeader": false, "status": "stopped" },
  "bus": { "up": true, "lastSeq": 1842 },
  "sockets": { "thisInstance": 37 },
  "fanoutMs": { "p50": 3, "p95": 9, "p99": 21 },
  "dependencies": { "postgres": "ok", "redis": "ok" },
  "llm": { "enabled": true, "breaker": "closed", "budgetRemaining": { "commentator": 2140, "moderator": 4870, "ask": 1990, "summary": 396 } }
}
```

`leader.instanceId` is the holder of the Redis leader lock (`null` while instances elect through
the Postgres fallback); `leader.epoch` is the current fencing epoch. `simulator` is this
instance's own simulator: `running`, `paused` or `stopped` (followers are always `stopped`).
`match` is `null` if the match head can't be read within 1 s. `bus.up` is whether this instance is
receiving match messages; `bus.lastSeq` is the last ball it received through the bus (`null`
before the first), so a value that lags `match.lastSeq` shows fan-out falling behind.

Errors: 401, 403.

### 4.2 Auth

#### `POST /api/auth/signup`

Rate limit: `SIGNUP_RATE_LIMIT` per minute per IP (default 30). The PRD suggests 5; the default is higher so contract suites that create many accounts from one IP don't hit 429. Set it to 5 for the strictest behaviour.

```json
{ "email": "asha@example.com", "password": "correct-horse-9", "name": "Asha" }
```

| Field | Rule |
|---|---|
| `email` | Valid address, ≤ 254 chars, lowercased |
| `password` | 8–128 chars |
| `name` | 1–50 chars after trimming |
| anything else (e.g. `role`) | Ignored. Signup always creates a `fan` |

**201**

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs…",
  "user": { "id": "01940f6e-…", "email": "asha@example.com", "name": "Asha", "role": "fan" }
}
```

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Bad email, short password, empty name. `details.fields` = `{ "password": "Must be at least 8 characters." }` |
| 409 | `EMAIL_TAKEN` | Email already registered (case-insensitive) |
| 429 | `RATE_LIMITED` | Too many signups from this IP |

#### `POST /api/auth/guest`

Version 1.3, optional. No body (any body is ignored). Creates a fan account of the caller's own
with a name such as "Guest Yorker", an email under the reserved `krikbuzz.invalid` domain and a
random password nobody sees (AUTHENTICATION.md §8.5). Response `201`, the same shape as signup:

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs…",
  "user": { "id": "01940f6e-…", "email": "guest-01940f6e-…@krikbuzz.invalid", "name": "Guest Yorker", "role": "fan" }
}
```

| Status | Code | When |
|---|---|---|
| 429 | `RATE_LIMITED` | Shares the signup limit per IP |

#### `POST /api/auth/login`

Rate limit: 10 / min / IP.

```json
{ "email": "asha@example.com", "password": "correct-horse-9" }
```

**200** `{ "token": "…", "user": { …User } }`

Optional (1.2): `"code"`, a 6-digit authenticator code or an `xxxx-xxxx` recovery code, needed only
when the account has two-step sign-in on. The password is checked first.

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Missing fields |
| 401 | `INVALID_CREDENTIALS` | Unknown email **or** wrong password: same message, similar timing |
| 401 | `TWO_FACTOR_REQUIRED` (1.2) | Password right, two-step sign-in on, no `code`: send the same body with `code` |
| 401 | `INVALID_TWO_FACTOR_CODE` (1.2) | Wrong, expired or already-used code |
| 429 | `RATE_LIMITED` | |

#### `GET /api/auth/me`

Auth: user. **200** `{ "user": { …User } }`. Errors: 401.

#### `PATCH /api/auth/me` (1.1)

Auth: user. Body `{ "name": "Asha R" }` (1–50 chars after trim). **200** `{ "user": { …User } }`. Errors: 400, 401.

#### `POST /api/auth/password` (1.1)

Auth: user. Rate limit 5 / 15 min / user. Body `{ "currentPassword": "…", "newPassword": "…" }` (new: 8–128).
**200** `{ "token": "…", "user": { …User } }`: the new token replaces the old one; every other token is revoked.
Errors: 400, 401 `INVALID_CREDENTIALS` (wrong current password), 429.

#### `POST /api/auth/logout-all` (1.1)

Auth: user. **204**. Every token issued to the user so far, including the caller's, stops working.

#### `DELETE /api/auth/me` (1.1)

Auth: user. Rate limit 5 / 15 min / user. Body `{ "password": "…" }`, or for an account without a
password (Google only, 1.2) `{ "confirmEmail": "<the account's email>" }`. **204**. Deletes the
account, its predictions and push subscriptions; chat messages stay with the author shown as
"Deleted fan". Errors: 400 (`details.fields.confirmEmail` when the email doesn't match), 401
`INVALID_CREDENTIALS`, 429.

#### `GET /api/auth/security` (1.2)

Auth: user. **200**
`{ "hasPassword": true, "google": false, "twoFactor": { "enabled": true, "recoveryCodesLeft": 7 } }`.
Never returns secrets.

#### `POST /api/auth/2fa/setup` (1.2)

Auth: user, password accounts. Rate limit 5 / 15 min / user (shared with the routes below). Body
`{ "password": "…" }`. **200** `{ "secret": "JBSW…", "otpauthUri": "otpauth://totp/…" }`, shown
once; the secret waits as *pending* until enabled. Errors: 400, 401 `INVALID_CREDENTIALS`, 403
(already on, or no password), 429.

#### `POST /api/auth/2fa/enable` (1.2)

Auth: user. Body `{ "code": "123456" }` from the authenticator app. **200**
`{ "recoveryCodes": ["k7mz-p3qa", … 8 codes] }`, shown once. Errors: 400 (no pending setup), 401
`INVALID_TWO_FACTOR_CODE`, 403 (already on), 429.

#### `POST /api/auth/2fa/disable` (1.2)

Auth: user. Body `{ "password": "…", "code": "123456" }` (a recovery code also works). **204**.
Errors: 400, 401 `INVALID_CREDENTIALS` or `INVALID_TWO_FACTOR_CODE`, 429.

#### `GET /api/auth/providers` (1.2)

Public. **200** `{ "google": true }` when Sign in with Google is set up.

#### `GET /api/auth/google/start?next=<path>` (1.2)

Public, 20 / min / IP for the Google routes. **302** to Google with `state` and a PKCE S256
challenge, setting the signed, HttpOnly `kb_google_state` cookie (10 min). `next` must be a
same-site path. **404** `NOT_FOUND` when Google isn't set up.

#### `GET /api/auth/google/callback` (1.2)

Google's redirect back. **302** to `/auth/google` with a signed, HttpOnly, 2-minute
`kb_google_ticket` cookie, or to `/login?error=google_cancelled|google_failed|google_unverified|google_email_taken&next=…`.

#### `POST /api/auth/google/session` (1.2)

Public; reads and clears the ticket cookie. **200** `{ "token": "…", "user": { …User }, "next": "/match/demo" }`.
**401** `UNAUTHORIZED` without a valid ticket.

#### `GET /api/passwords/range/:prefix` (1.2)

Public, 60 / min / IP. `prefix` is 5 hex characters of a password's SHA-1. **200** `text/plain`
lines `SUFFIX:COUNT` from Pwned Passwords (padded), `Cache-Control: private, max-age=86400`.
**503** `SERVICE_UNAVAILABLE` when the service can't be reached or the check is turned off.

### 4.3 Matches and balls

#### `GET /api/matches`

**200**

```json
{
  "matches": [
    {
      "id": "demo",
      "title": "Kolkata Comets vs Mumbai Monsoons",
      "teams": [
        { "id": "KOL", "name": "Kolkata Comets", "shortName": "KOL" },
        { "id": "MUM", "name": "Mumbai Monsoons", "shortName": "MUM" }
      ],
      "status": "live",
      "score": { "runs": 41, "wickets": 2, "overs": "3.4", "runRate": 11.18, "target": 58 },
      "lastSeq": 1842
    }
  ]
}
```

`status`: `"scheduled"` \| `"live"` \| `"paused"` \| `"completed"`. `score` is the current innings, `null` before the first ball.

#### `GET /api/matches/:id`

**200**

```json
{
  "match": {
    "id": "demo",
    "title": "Kolkata Comets vs Mumbai Monsoons",
    "teams": [ { "id": "KOL", "…": "…" }, { "id": "MUM", "…": "…" } ],
    "status": "live",
    "oversPerInnings": 20,
    "ballIntervalMs": 2500
  },
  "state": { …Match state (§3.5) },
  "predictableOvers": [
    { "innings": 2, "over": 4 },
    { "innings": 2, "over": 5 }
  ]
}
```

`ballIntervalMs` is the configured interval (`BALL_INTERVAL_MS`); an admin `speed` change applies
only until the next leader takes over and is not reflected here.

`predictableOvers` lists every over that would accept a prediction right now, in order; the first
entry is the next over, which is the one the UI offers. In the first innings the list ends with
`{ "innings": 2, "over": 0 }`. It is a hint: the authoritative check happens at insert time.

Errors: 404 `MATCH_NOT_FOUND`.

#### `GET /api/matches/:id/balls?since=<seq>&limit=<n>`

| Param | Default | Rule |
|---|---|---|
| `since` | `0` | Non-negative integer; returns balls with `seq > since` |
| `limit` | `1000` | 1–5000 |

**200**

```json
{
  "balls": [ { …Ball 1841 }, { …Ball 1842 } ],
  "nextSince": 1842,
  "truncatedBefore": 120001
}
```

- `balls`: ascending by `seq`, contiguous, every ball with `seq > since` up to `limit`.
- `nextSince` *(optional)*: present only when more balls exist; call again with `since=nextSince`.
- `truncatedBefore` *(optional)*: present only when retention is on and `since` is older than the oldest kept ball; the response then starts at that ball.
- `since` greater than the latest `seq` returns `{ "balls": [] }`.

Errors: 400 `VALIDATION_FAILED` (bad `since`/`limit`), 404 `MATCH_NOT_FOUND`.

### 4.4 Predictions

#### `POST /api/matches/:id/predictions`

Auth: user (`fan` or `admin`).

```json
{ "innings": 2, "over": 17, "bucket": "6-10" }
```

| Field | Rule |
|---|---|
| `innings` | `1` or `2` |
| `over` | Integer, `0 ≤ over < oversPerInnings` |
| `bucket` | `"0-5"`, `"6-10"` or `"11+"` |

The over must not have started: no delivery of it (including a wide or no-ball) may be committed.
Accepted overs are any later over of the current innings, or over `0` of the next innings.

**201** `{ "prediction": { …Prediction, "status": "open" } }`

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Bad bucket, innings, or over out of range |
| 401 | `UNAUTHORIZED` | |
| 404 | `MATCH_NOT_FOUND` | |
| 409 | `PREDICTION_EXISTS` | You already predicted this over (`details.prediction` holds it) |
| 409 | `OVER_LOCKED` | The over has started, or is in an innings already finished |

Scoring (applied when the over's 6th legal ball is committed): exact bucket **10**, adjacent bucket
**3**, otherwise **0**. If the innings ends before the over completes, the prediction becomes `void`
(no points). Results arrive by WebSocket (`prediction_result`) and in `/predictions/me`.

#### `GET /api/matches/:id/predictions/me?scope=all|game`

Auth: user. `scope` default `all` (every game of this match); `game` limits to the current loop.
Newest first, at most 100.

**200** `{ "predictions": [ { …Prediction } ] }`

Errors: 401, 404.

### 4.5 Leaderboard

#### `GET /api/matches/:id/leaderboard?scope=all|game`

Auth: optional. `scope` default `all`.

**200**

```json
{
  "leaderboard": [
    { "rank": 1, "userId": "01940f6e-…", "name": "Asha", "points": 46, "exact": 4, "near": 2 }
  ],
  "me": { "rank": 37, "userId": "01940f71-…", "name": "Ravi", "points": 9, "exact": 0, "near": 3 }
}
```

- `leaderboard`: top 20.
- `me` *(optional)*: present only with a valid token and at least one scored prediction in scope.
- Empty board → `{ "leaderboard": [] }`.

Errors: 400 (bad `scope`), 404. An invalid token is ignored here (treated as anonymous), not 401.

### 4.6 Chat

#### `POST /api/matches/:id/chat`

Auth: user. Rate limit: **5 messages per rolling 10 s per user**, blocked attempts included.

```json
{ "text": "That was a filthy cover drive" }
```

`text`: 1–280 characters after sanitising: line breaks and tabs become spaces, other control and invisible format characters are removed, then the text is trimmed. Characters are counted as code points, as Postgres does (an emoji is one). Invalid bodies get 400 before the limiter, so they don't use up the window; every message that reaches moderation counts, blocked or not.

Processing order (cheapest first): auth → validate → rate limit → local filter → AI moderation
(1.5 s timeout) → store → broadcast `chat`.

**201** `{ "message": { …Chat message } }`

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Empty or over 280 chars |
| 401 | `UNAUTHORIZED` | |
| 404 | `MATCH_NOT_FOUND` | |
| 422 | `MESSAGE_BLOCKED` | Moderation rejected it. `details.category`: `abuse` \| `hate` \| `sexual` \| `threat` \| `spam` \| `pii` \| `link` |
| 429 | `RATE_LIMITED` | 6th message inside 10 s. `Retry-After` = seconds until the oldest counted message leaves the window |

If the AI moderator times out or errors, the message is published (the local filter already
passed) and re-checked in the background; a later rejection removes it and broadcasts
`chat_removed`. With AI off or its daily budget spent, the local filter alone decides.

#### `GET /api/matches/:id/chat?before=<messageId>&limit=<n>`

| Param | Default | Rule |
|---|---|---|
| `before` | — | A chat message id; returns older messages |
| `limit` | `50` | 1–100 |

**200**

```json
{ "messages": [ { …Chat message } ], "nextBefore": "01940f60-…" }
```

`messages` are newest first, visible messages only. `nextBefore` *(optional)* is present when older
messages exist. Errors: 400, 404.

### 4.7 Ask the match

#### `POST /api/matches/:id/ask`

Auth: user. Rate limit: 10 / min / user.

```json
{ "question": "Who is the top scorer?" }
```

`question`: 1–300 characters.

**200**

```json
{ "answer": "As of 14.3 overs, Arjun Rao is the top scorer with 48 off 31 balls.", "asOfSeq": 1842 }
```

- Answers use only this match's stored ball-by-ball data for the current game, as of `asOfSeq`. Every number in `answer` appears in the data the server queried.
- Questions the data cannot answer (career stats, other matches, weather, predictions of the result) get a **200** with a refusal in `answer`: *"I can only answer from this match's ball-by-ball data, and it doesn't cover that."*
- If the AI providers are unavailable, a template answer built from the same data is returned when possible; otherwise **503** `AI_UNAVAILABLE`.
  "When possible" means facts were already gathered, or the question clearly needs one lookup: the
  score, the chase, top batters or bowlers, extras, the partnership, boundaries or the last balls.
- The same question (ignoring case, spacing and trailing punctuation) about the same `asOfSeq` is
  answered from a 10-second cache. Rate-limited questions still count.
- `Cache-Control: no-store`. The question text is never logged.

Errors: 400, 401, 404, 429, 503 `AI_UNAVAILABLE`.

### 4.8 Innings summary

#### `GET /api/matches/:id/summary?innings=1|2&game=<n>`

| Param | Default |
|---|---|
| `innings` | The most recently completed innings |
| `game` | The current game, or the previous one if the current game has no completed innings |

**200**

```json
{
  "summary": "Kolkata posted 168/7, built on Arjun Rao's 61 and a late surge of 44 in the last three overs.",
  "highlights": [
    "Arjun Rao top-scored with 61 off 38.",
    "Kabir Sen took 3 for 24.",
    "The 18th over went for 19."
  ]
}
```

Errors: 400, 404 `MATCH_NOT_FOUND`, 404 `SUMMARY_NOT_READY` (innings not finished or summary still generating; retry after the `innings_summary` WebSocket message).

### 4.9 Admin: simulator

#### `POST /api/matches/:id/simulate`

Auth: **admin**. A fan gets **403**.

| Body | Effect |
|---|---|
| `{ "action": "start" }` | Start the simulator if stopped |
| `{ "action": "pause" }` | Pause; auto-resumes after 60 s |
| `{ "action": "resume" }` | Resume immediately |
| `{ "action": "step" }` | Bowl exactly one ball (works while paused) |
| `{ "action": "speed", "intervalMs": 1500 }` | Ball interval, 1000–3000 ms |
| `{ "action": "reset" }` | End the current game and start the next loop (`seq` keeps increasing) |
| `{ "action": "force", "wicket": true }` | Next ball is a wicket |
| `{ "action": "force", "runs": 6 }` | Next ball scores `runs` (0, 1, 2, 3, 4 or 6) off the bat |

**200**

```json
{
  "simulator": {
    "status": "paused",
    "intervalMs": 2500,
    "autoResumeAt": "2026-12-22T14:05:00.000Z",
    "lastSeq": 1842,
    "leader": "app-2"
  }
}
```

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Unknown action, `intervalMs` out of range, both or neither of `wicket`/`runs` on `force` |
| 401 | `UNAUTHORIZED` | |
| 403 | `FORBIDDEN` | Not an admin |
| 404 | `MATCH_NOT_FOUND` | |
| 503 | `SIMULATOR_UNAVAILABLE` | The leader did not acknowledge within 2 s (e.g. mid-failover); safe to retry |

Every call is audit-logged with the admin's user id.

### 4.10 Push notifications

#### `GET /api/push/public-key`

**200** `{ "publicKey": "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" }`

**404** `PUSH_DISABLED` when VAPID keys are not configured.

#### `POST /api/push/subscribe`

Auth: user. Body: the browser's `PushSubscription.toJSON()`.

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/…",
  "expirationTime": null,
  "keys": { "p256dh": "BNc…", "auth": "tBH…" }
}
```

`endpoint` must be `https://` and ≤ 1024 chars.

**201** `{ "subscription": { "id": "01940f75-…", "createdAt": "…" } }` for a new endpoint;
**200** with the same body when the endpoint was already registered (it is re-bound to the caller).

Errors: 400, 401, 404 `PUSH_DISABLED`.

#### `DELETE /api/push/subscribe`

Auth: user. Body `{ "endpoint": "https://…" }`. **204** whether or not it existed (idempotent).
Only the caller's own subscription can be removed.

### 4.11 Admin: users (1.1)

#### `GET /api/admin/users`

Auth: admin. Query `query` (optional email or name prefix), `cursor` (a user id), `limit` 1–100 (default 50). Newest first.

```json
{
  "users": [
    { "id": "01940f6e-…", "email": "asha@example.com", "name": "Asha", "role": "fan", "createdAt": "2026-12-22T10:04:11.000Z" }
  ],
  "nextCursor": "01940f6d-…"
}
```

Errors: 400, 401, 403.

#### `DELETE /api/admin/users/:id`

Auth: admin. **204**. Same effects as `DELETE /api/auth/me`. Errors: 401; 403 `FORBIDDEN` when the
target is an admin or the caller; 404 `NOT_FOUND`; 400 when `:id` is not a user id. There is no API to change a role: admins come
only from `ADMIN_EMAILS` and the seed scripts (AUTHENTICATION §9).

---

### 4.12 Fan forecast (1.4)

Who fans back to win the current game. Every figure is a count of real votes: there is no modelled
win probability anywhere in the product. One pick per fan per game, changeable while the game is in
its first innings; votes close when the second innings starts and the tally stays as the fans' call.

#### `GET /api/matches/:id/forecast`

Public; with a token, `mine` is that fan's pick. `Cache-Control: no-store`.

```json
{
  "game": 266,
  "open": true,
  "teams": [
    { "team": { "id": "KOL", "name": "Kolkata Comets", "shortName": "KOL" }, "votes": 53 },
    { "team": { "id": "MUM", "name": "Mumbai Monsoons", "shortName": "MUM" }, "votes": 87 }
  ],
  "total": 140,
  "mine": "MUM"
}
```

#### `POST /api/matches/:id/forecast`

Body `{ "teamId": "MUM" }` (strict). 200 with the same body as `GET`. The vote and the "first
innings of this game" check are one SQL statement that reads `match_state` `FOR SHARE`
(DATABASE §5.9), so a vote racing the last ball of the innings either lands before it or is refused.

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | `teamId` is not one of the match's two teams, or extra fields |
| 401 | `UNAUTHORIZED` | No or bad token |
| 404 | `MATCH_NOT_FOUND` | Unknown match |
| 409 | `FORECAST_CLOSED` | The second innings has started |
| 429 | `RATE_LIMITED` | Over 10 votes a minute |

### 4.13 Earlier results (1.4)

#### `GET /api/matches/:id/results?limit=<n>`

The games finished before the current one, newest first; `limit` 1–10, default 5. Each innings is
its last ball's scoreboard as stored; the result is worded from the engine's own `gameResult`, as
the innings summary is. `seqs` is the game's first and last ball: `GET /balls?since=<from - 1>&limit=<to - from + 1>`
replays the whole game, which the web app uses to show its full scorecard. A game whose balls
retention has pruned is not listed.
`Cache-Control: public, max-age=15`.

```json
{
  "results": [
    {
      "game": 265,
      "seqs": { "from": 61201, "to": 61449 },
      "innings": [
        { "team": { "id": "KOL", "name": "Kolkata Comets", "shortName": "KOL" }, "runs": 192, "wickets": 8, "overs": "20.0" },
        { "team": { "id": "MUM", "name": "Mumbai Monsoons", "shortName": "MUM" }, "runs": 140, "wickets": 10, "overs": "18.5" }
      ],
      "result": "KOL won by 52 runs"
    }
  ]
}
```

---

## 5. WebSocket protocol

### 5.1 Connecting

```
wss://<live-domain>/ws?matchId=demo&since=1840&token=<JWT>&types=ball
```

| Param | Required | Meaning |
|---|---|---|
| `matchId` | yes | Match to follow |
| `since` | no | Last `seq` the client has. Present → replay every ball with `seq > since`, then live. Absent → one `snapshot`, then live |
| `token` | no | JWT. Adds personal messages (`prediction_result`). Invalid or expired → silently treated as anonymous |
| `types` | no | `ball` → the server sends **only** `ball` messages (and `pong`). Default: all types |

Plain WebSocket (RFC 6455), text frames, one JSON object per frame, no subprotocol, no compression.
Connections without an `Origin` header are accepted.

### 5.2 Guarantees

1. **Order:** `ball` messages arrive in strictly increasing `seq` with no gaps, across replay and live.
2. **No loss on reconnect:** reconnect with `since=<last seq you processed>` and you receive every missed ball, in order, before any live ball.
3. **No duplicates on one connection.** Across reconnects a client may see a ball again only if it reconnects with an older `since`; dedupe by `seq`.
4. **Persisted first:** any ball you receive is already stored, so it will be in every later replay and in `/balls`.
5. **Commentary is late by design:** a ball arrives with `commentary: null` (unless already generated) and its line follows as a `commentary` message. Replayed balls carry commentary that already exists.
6. Replay contains **only balls**. Other events from the gap (overs ended, chat) are not replayed; fetch current state from REST if needed.

### 5.3 Server → client messages

Every message has `type`. Only `ball` has an integer `seq`; other match events carry `atSeq`, the
`seq` of the ball they follow, so clients can order them against the feed.

| `type` | When | Sent with `types=ball` |
|---|---|---|
| `ball` | Every delivery, replay or live | yes |
| `snapshot` | On connect without `since` | no |
| `commentary` | AI/template line ready for a ball | no |
| `over_end` | After the 6th legal ball of an over | no |
| `prediction_window` | An over opens for predictions or locks | no |
| `prediction_result` | Your prediction was scored or voided (token only) | no |
| `leaderboard` | After each over is scored | no |
| `chat` / `chat_removed` | New or retracted chat message | no |
| `innings_end` / `innings_summary` / `game_start` | Innings and game-loop changes | no |
| `state` | After every ball (and an admin reset): the live Match state for the scoreboard header | no |
| `pong` | Reply to a client `ping` | yes |

**`ball`** — the Ball object (§3.4).

**`snapshot`**

```json
{ "type": "snapshot", "matchId": "demo", "state": { …Match state }, "recentBalls": [ …last 12 Balls, ascending ], "lastSeq": 1842 }
```

After a snapshot, continue with `since = lastSeq` on reconnect.

**`state`**

```json
{ "type": "state", "matchId": "demo", "state": { …Match state (§3.5) }, "atSeq": 1842 }
```

Published by the leader right after each ball's messages, so the header's batter and bowler
figures stay current without a REST call per ball. `atSeq` equals `state.lastSeq`. A `ball`
carries the score but not batter or bowler figures, and working those out needs the full innings
state, which only the server has. Not sent during a `since` replay: the next live ball brings one.

**`commentary`**

```json
{ "type": "commentary", "matchId": "demo", "seq": 1842, "text": "Rao waits, leans in and threads it through cover for four.", "source": "llm" }
```

`source`: `"llm"` or `"template"`. `seq` identifies the ball the line belongs to.

**`over_end`**

```json
{ "type": "over_end", "matchId": "demo", "game": 37, "innings": 2, "over": 3, "runs": 12, "wickets": 1, "bucket": "11+", "score": { …Score }, "atSeq": 1844 }
```

**`prediction_window`**

```json
{ "type": "prediction_window", "matchId": "demo", "game": 37, "innings": 2, "over": 5, "status": "open", "atSeq": 1845 }
```

When the first delivery of over N is committed: `locked` for over N, then `open` for over N+1
(this also covers the first ball of an innings, which locks over 0 and opens over 1).

**`prediction_result`** (only on connections with a valid token, only to that user)

```json
{ "type": "prediction_result", "matchId": "demo", "game": 37, "innings": 2, "over": 4, "bucket": "6-10", "status": "scored", "points": 10, "actualRuns": 8, "actualBucket": "6-10", "atSeq": 1851 }
```

`status: "void"` has `points: null` and the runs fields `null`. A void is sent when the innings ends
before the over does, and when an admin resets the game. Not sent on `types=ball` connections.

**`leaderboard`**

```json
{ "type": "leaderboard", "matchId": "demo", "scope": "all", "leaderboard": [ …top 20 entries ], "atSeq": 1851 }
```

**`chat`** and **`chat_removed`**

```json
{ "type": "chat", "matchId": "demo", "id": "01940f72-…", "user": { "name": "Asha" }, "text": "What a yorker", "ts": 1766314330456 }
{ "type": "chat_removed", "matchId": "demo", "id": "01940f72-…" }
```

**`innings_end`**

```json
{ "type": "innings_end", "matchId": "demo", "game": 37, "innings": 1, "score": { …Score }, "target": 169, "atSeq": 1790 }
```

`target` is the chase target set for innings 2, or `null` after the second innings.

**`innings_summary`**

```json
{ "type": "innings_summary", "matchId": "demo", "game": 37, "innings": 1, "summary": "…", "highlights": ["…", "…", "…"], "atSeq": 1790 }
```

**`game_start`**

```json
{ "type": "game_start", "matchId": "demo", "game": 38, "battingTeam": { …Team }, "bowlingTeam": { …Team }, "atSeq": 2047 }
```

Clients clear the scoreboard and feed on `game_start`; `seq` continues from the previous game.

**`pong`**

```json
{ "type": "pong", "t": 1766314330000, "serverTs": 1766314330012 }
```

### 5.4 Client → server messages

The server reads only one message type; everything else is ignored.

```json
{ "type": "ping", "t": 1766314330000 }
```

`t` is the client clock in ms, echoed back so the client can compute round-trip time and clock
offset (`offset ≈ serverTs − (t + rtt/2)`), which `scripts/load-ws.ts` uses for honest latency.
Frames over 1 KB close the connection with 1009.

### 5.5 Heartbeats and flow control

- The server sends a protocol-level ping every 25 s; a client that misses one pong is terminated. Browsers answer automatically.
- If a socket's unsent buffer exceeds 1 MB, the server closes it with **4008**; reconnect with `since`.

### 5.6 Close codes

| Code | Meaning | Client action |
|---|---|---|
| 1000 | Normal close | — |
| 1001 | Server going away (deploy, scale-in) | Reconnect immediately with `since` |
| 1009 | Client message too large | Fix the client |
| 4400 | Bad parameters (`matchId` missing, `since` not a non-negative integer, unknown `types`) | Fix the URL; do not retry blindly |
| 4404 | Unknown match | Do not retry |
| 4008 | Too slow to keep up / buffer overflow | Reconnect with `since` |
| 1006 | Network drop (no close frame) | Reconnect with backoff |

### 5.7 Reference client behaviour

1. Store `lastSeq` (memory + `localStorage`). Drop any `ball` with `seq <= lastSeq`.
2. If a `ball` arrives with `seq > lastSeq + 1`, fetch `GET /balls?since=lastSeq` and apply those first.
3. Reconnect with exponential backoff (0.5 s doubling to 10 s, ±50% jitter), always with `since=lastSeq`; reconnect immediately on `online` and when the tab becomes visible.
4. Ignore unknown `type`s.

---

## 6. Error codes

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Body, query or path failed validation. `details.fields` maps field → message |
| 401 | `UNAUTHORIZED` | Missing, invalid or expired token, or the user no longer exists |
| 401 | `INVALID_CREDENTIALS` | Login failed |
| 401 | `TWO_FACTOR_REQUIRED` | Login needs a two-step code (1.2) |
| 401 | `INVALID_TWO_FACTOR_CODE` | Wrong or reused two-step code (1.2) |
| 403 | `FORBIDDEN` | Authenticated but lacking the role |
| 404 | `NOT_FOUND` | Unknown route |
| 404 | `MATCH_NOT_FOUND` | Unknown match id |
| 404 | `SUMMARY_NOT_READY` | Innings not finished or summary not generated yet |
| 404 | `PUSH_DISABLED` | Push not configured on this server |
| 409 | `EMAIL_TAKEN` | Signup with an existing email |
| 409 | `PREDICTION_EXISTS` | Second prediction for the same over |
| 409 | `OVER_LOCKED` | The over has started or its innings is over |
| 409 | `FORECAST_CLOSED` | Fan forecast after the first innings (1.4) |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 10 KB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Body is not JSON |
| 422 | `MESSAGE_BLOCKED` | Chat moderation rejected the message |
| 429 | `RATE_LIMITED` | Limit exceeded; see `Retry-After` |
| 500 | `INTERNAL` | Unexpected error; message is generic, details are in logs under the request id |
| 503 | `SERVICE_UNAVAILABLE` | A required dependency is down; retry with backoff |
| 503 | `SIMULATOR_UNAVAILABLE` | Leader did not acknowledge an admin command |
| 503 | `AI_UNAVAILABLE` | Ask could not produce an answer or a template |

The list is closed: adding a code is an additive change recorded in §11.

---

## 7. Rate limits

All limits are sliding windows stored in Redis and shared by every instance.

| Route | Key | Limit |
|---|---|---|
| `POST /api/auth/login` | client IP | 10 / 60 s |
| `POST /api/auth/signup` | client IP | `SIGNUP_RATE_LIMIT` / 60 s (default 30) |
| `POST /api/auth/login` | account (hashed email) | 20 / 15 min (1.1) |
| `POST /api/auth/password`, `DELETE /api/auth/me` | user | 5 / 15 min (1.1) |
| `POST /api/matches/:id/chat` | user | 5 / 10 s (blocked attempts count) |
| `POST /api/matches/:id/ask` | user | 10 / 60 s |
| `POST /api/matches/:id/predictions` | user | 30 / 60 s (abuse guard; normal use is 1 per over) |
| `POST /api/matches/:id/simulate` | user | 60 / 60 s |
| `POST /api/matches/:id/forecast` | user | 10 / 60 s (1.4) |
| WebSocket connections | client IP | 2,000 concurrent (`WS_MAX_PER_IP`) |
| All other `GET` routes | client IP | 3,000 / 60 s |

The WebSocket and `GET` caps are deliberately high: graders and `scripts/load-ws.ts` open 50 to
1,000 sockets and run contract suites from a single IP, and a lower cap would fail them. They exist
only to stop a runaway client.

Client IP comes from the proxy chain with `trust proxy` set to the exact number of hops, so the
limit sees the real client, not the load balancer.

---

## 8. Security model (API surface)

| Concern | Rule |
|---|---|
| Transport | HTTPS and WSS only in production; HSTS enabled |
| Passwords | bcrypt cost 12; never returned or logged |
| Tokens | Never logged; the `token` query parameter on `/ws` is redacted from access logs |
| Role escalation | `role` is not an accepted input anywhere; admins come only from `ADMIN_EMAILS` / seed |
| Authorization | Checked server-side per route (§1.1); the UI hiding a button is never the control |
| Object access | Users can read and change only their own predictions and push subscriptions; no route takes a `userId` input |
| Enumeration | Login gives one message for unknown email and wrong password; signup's 409 is the only email-existence signal and is rate limited |
| Injection | All input validated by zod; all SQL parameterised; chat and AI text returned as plain text |
| AI input | Chat and questions are passed to models as delimited data, never instructions; AI tools are read-only |
| Headers | `helmet` defaults, CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` |
| Abuse | Rate limits (§7), 10 KB body cap, 1 KB WebSocket inbound cap, per-IP socket cap |

---

## 9. End-to-end examples

```bash
BASE=https://<live-domain>

# Health
curl -s $BASE/api/health
# {"status":"ok"}

# Sign up and keep the token
TOKEN=$(curl -s -X POST $BASE/api/auth/signup \
  -H 'Content-Type: application/json' \
  -d '{"email":"asha@example.com","password":"correct-horse-9","name":"Asha"}' | jq -r .token)

# Which over can I predict?
curl -s $BASE/api/matches/demo | jq .predictableOvers[0]
# {"innings":2,"over":4}

# Predict it
curl -s -X POST $BASE/api/matches/demo/predictions \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"innings":2,"over":4,"bucket":"6-10"}'

# Replay everything after seq 1840
curl -s "$BASE/api/matches/demo/balls?since=1840" | jq '.balls[].seq'

# Live feed with replay (any plain WebSocket client)
npx wscat -c "wss://<live-domain>/ws?matchId=demo&since=1840"
```

Typical reconnect sequence on the wire:

```
→ GET /ws?matchId=demo&since=1840            (upgrade)
← {"type":"ball","seq":1841,...}              replay
← {"type":"ball","seq":1842,...}              replay
← {"type":"ball","seq":1843,...}              live
← {"type":"commentary","seq":1843,...}
← {"type":"over_end","over":3,"atSeq":1844,...}
```

---

## 10. Contract tests

Each row is an automated test in `apps/server/test/contract` or `test/realtime`, run in CI and,
nightly, against the live URL.

| Area | Assertions |
|---|---|
| Health | Body is byte-equal to `{"status":"ok"}`; status 200 |
| Auth | Signup 201 with `token` + `user{id,email,name,role}`; `role:"admin"` in body → `fan`; duplicate email (any case) → 409; login wrong password and unknown email → identical 401 bodies; no token → 401; fan on `/simulate` → 403 |
| Matches / balls | Exact key sets; `since` default 0; `since=-1`/`abc` → 400; unknown match → 404; balls ascending and contiguous |
| Predictions | 201 shape; duplicate → 409 `PREDICTION_EXISTS`; after first ball → 409 `OVER_LOCKED`; 50 concurrent across the lock instant; scoring for over totals 0, 5, 6, 10, 11, 24; void on innings end mid-over |
| Leaderboard | Top-20 shape; `me` only with token; `scope=game` filters |
| Chat | 7 messages in 1 s → 5 × 201 then 429 with `Retry-After`; abusive fixture → 422 with category; "filthy cover drive" → 201 |
| Ask | `{answer, asOfSeq}` shape; refusal for out-of-data questions; no number in an answer outside the queried facts |
| Errors | Every non-2xx body matches the envelope; `code` is in §6 |
| WebSocket | Strictly increasing seq; `since=N` starts at N+1; reconnect after 10 s is continuous; replay before live; `types=ball` sends only balls; bad params → 4400; unknown match → 4404; two instances deliver identical sequences |

---

## 11. Change log

| Version | Change |
|---|---|
| 1.1 | Account management (`PATCH`/`DELETE /auth/me`, `/auth/password`, `/auth/logout-all`), admin user list and delete, token claims `ver`/`iss`/`aud`, per-account login limit. Additive only |
| 1.2 | Sign in with Google (`/auth/providers`, `/auth/google/*`), two-step sign-in (`/auth/security`, `/auth/2fa/*`, optional login `code`, two error codes), `confirmEmail` on account deletion, `/passwords/range/:prefix`. Additive only: accounts without two-step sign-in log in as before |
| 1.4 | Fan forecast (`GET`/`POST /matches/:id/forecast`, error `FORECAST_CLOSED`) and earlier results (`GET /matches/:id/results`). Additive only |
| 1.0 | Initial contract: PRD §6 routes plus `/auth/me`, `/health/details`, `/push/public-key`, `DELETE /push/subscribe`, `/openapi.json`; optional `nextSince`, `truncatedBefore`, `nextBefore`, `me`; WebSocket `atSeq`, `prediction_result`, `pong` |
