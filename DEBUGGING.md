# Krikbuzz Live — Debugging and Troubleshooting Guide

How to find and fix problems in Krikbuzz Live: a method that works for any bug, the tools and
signals the system gives you, and symptom-by-symptom playbooks for the frontend, API, realtime
feed, simulator, database, Redis, Claude, push, deployment and CI.

Sources of truth: [ARCHITECTURE.md](ARCHITECTURE.md) §7, §16, §20 · [API.md](API.md) §4.1, §5, §6 ·
[DATABASE.md](DATABASE.md) §5–§8 · [AGENTS.md](AGENTS.md) §4, §8, §12 ·
[AUTHENTICATION.md](AUTHENTICATION.md) · [TESTING.md](TESTING.md) §8, §14 · [SETUP.md](SETUP.md) §11 ·
[FEATURES.md](FEATURES.md) (edge cases per feature).

> **Safety first.** Never paste tokens, passwords, `.env` contents or API keys into issues, chat or
> logs. Never "fix" a failure by dropping a database constraint, raising a rate limit or skipping a
> test (AGENTS Part B). On production, prefer read-only commands; anything that writes is marked ⚠.

---

## Contents

1. [The debugging method](#1-the-debugging-method)
2. [Triage in 5 minutes](#2-triage-in-5-minutes)
3. [Tools and signals](#3-tools-and-signals)
4. [Local setup problems](#4-local-setup-problems)
5. [Auth and permissions](#5-auth-and-permissions)
6. [Realtime feed (WebSocket)](#6-realtime-feed-websocket)
7. [Simulator and leader election](#7-simulator-and-leader-election)
8. [Predictions and leaderboard](#8-predictions-and-leaderboard)
9. [Chat and moderation](#9-chat-and-moderation)
10. [AI agents and Claude](#10-ai-agents-and-claude)
11. [Database](#11-database)
12. [Redis](#12-redis)
13. [Frontend, PWA, push and voice](#13-frontend-pwa-push-and-voice)
14. [Deployment and production](#14-deployment-and-production)
15. [Tests and CI](#15-tests-and-ci)
16. [Performance](#16-performance)
17. [Incident runbooks](#17-incident-runbooks)
18. [After the fix](#18-after-the-fix)

---

## 1. The debugging method

1. **Reproduce.** Get exact steps, environment (local / prod-like / production), commit, time (IST) and any ids: `reqId`, `seq`, user id, match id. No reproduction → gather evidence first (§3), don't guess.
2. **Locate the layer.** Use the request path: browser → nginx/host edge → Express route / WS upgrade → service → repo → Postgres/Redis → bus → hub → socket → browser store → component. Find the first layer where the data is wrong.
3. **Compare with the contract.** The docs say what's correct: API.md for responses, DATABASE.md for data, AGENTS.md for AI behaviour, DESIGN.md for UI. A "bug" that matches the doc is a doc question; raise it instead of changing code silently.
4. **Form one hypothesis and test it** with the smallest check: one SQL query, one `curl`, one log filter. Change one thing at a time.
5. **Write a failing test** at the lowest layer that shows the bug (TESTING §14.2).
6. **Fix, then verify** locally, in CI, and on the environment where it was reported.
7. **Record** it: commit message references the test; README changelog; update the doc if behaviour changed.

### Where truth lives

| Question | Ground truth | Not ground truth |
|---|---|---|
| What happened in the match? | `balls` table (append-only ledger) | Redis, the browser store, a socket's view |
| What's the current score? | `match_state` (recomputable from `balls`) | Header on someone's phone |
| Who is ranked where? | DATABASE §5.4 SQL over `predictions` | Redis ZSET (a projection) |
| Who is the leader? | `matches.leader_epoch` + the instance holding the latest epoch | The Redis lock alone |
| What did Claude return? | `llm_call` log line + `commentary_source` column | What the UI showed |

---

## 2. Triage in 5 minutes

For "something is wrong on the live site":

```bash
curl -s https://<domain>/api/health
```

```bash
curl -s -H "X-Health-Token: $HEALTH_TOKEN" https://<domain>/api/health/details | jq
```

```bash
railway logs | grep -E '"level":(50|60)' | tail -50
```

Read `/api/health/details` like this:

| Field | Healthy | If not |
|---|---|---|
| `status` / HTTP code | `ok` / 200 | 503: look at `dependencies` → §11 or §12 |
| `match.lastBallAgeMs` | < 5,000 | > 10,000: simulator stalled → §7, runbook §17.1 |
| `leader.instanceId` | Set, stable | Null or flapping → §7 |
| `dependencies.postgres` / `redis` | `ok` | §11 / §12 |
| `fanoutMs.p99` | < 300 | Rising → §16 |
| `sockets.thisInstance` | Plausible | 0 on one instance while the other has many → load balancer or upgrade issue §6 |
| `llm.breaker` | `closed` | `open` → §10 |
| `llm.budgetRemaining.*` | > 0 | 0 → templates until midnight IST (expected) |

```mermaid
flowchart TD
  A["Report"] --> B{"/api/health ok?"}
  B -- no --> C["App down or not routed: §14"]
  B -- yes --> D{"details: lastBallAgeMs < 10 s?"}
  D -- no --> E["Simulator / leader: §7"]
  D -- yes --> F{"Dependencies ok?"}
  F -- no --> G["Postgres §11 / Redis §12"]
  F -- yes --> H{"Which feature?"}
  H --> I["Feed §6 · Predict §8 · Chat §9 · AI §10 · UI §13 · Auth §5"]
```

---

## 3. Tools and signals

### 3.1 Logs

pino JSON lines; every line has `instanceId`, and request lines have `reqId` (also returned to
clients in the `X-Request-Id` header and in 500 error bodies as `details.requestId`).

| Find | Filter |
|---|---|
| One request end to end | `grep '"reqId":"<id>"'` |
| One ball's story | `grep '"seq":1842'` (writer, publish, commentary, push) |
| All Claude calls | `grep '"msg":"llm_call"'`, then `jq '{agent,outcome,latencyMs,stopReason}'` |
| Auth failures | `grep -E 'auth_login_failed|auth_forbidden'` |
| Leader changes | `grep -E 'leader_(acquired|lost|renew_failed)'` |
| WebSocket closes | `grep '"msg":"ws_close"'` with `code` |
| Errors only | `jq 'select(.level >= 50)'` |

Log levels: `LOG_LEVEL=debug` locally prints SQL timings, bus messages and WS lifecycle. Keep `info`
in production; raise to `debug` only briefly, because debug is verbose at one ball every 2.5 s.

Never logged by design (so don't look for them): tokens, passwords, emails, full prompts with user
text (AUTHENTICATION §13).

### 3.2 Command-line tools

| Tool | Use |
|---|---|
| `curl -i` | Status, headers (`RateLimit-*`, `Retry-After`, `Cache-Control`, CSP) |
| `npx wscat -c "wss://<domain>/ws?matchId=demo&since=<n>"` | Watch the raw feed; send `{"type":"ping","t":1}` |
| `psql "$DATABASE_URL"` | Read-only queries (§11.3). Locally the app URL; in production use the read-only role for browsing |
| `redis-cli -u "$REDIS_URL"` | Inspect keys (§12.2) |
| `docker compose logs -f app1 app2` | Prod-like stack |
| `railway logs`, `railway status`, `railway variables` | Production (variables view shows names; don't print values on a shared screen) |
| `pnpm smoke -- --url <url>` | 16 grader checks in a minute (TESTING §11) |
| `pnpm load:ws -- --clients 20 --minutes 1` | Reproduce gaps/latency |

### 3.3 Browser tools

- **Network → WS → Messages:** every frame with `seq`; check ordering and the `since` in the URL on reconnect.
- **Application → Local Storage:** `kb.token` (decode at jwt.io-like tools *locally only*; never paste a production token into a website), last seq.
- **Application → Service Workers / Cache Storage / IndexedDB:** PWA state, offline scorecard.
- **Console:** the web app logs WS state transitions at `debug` level when `localStorage.kbDebug = '1'`.
- **Lighthouse / Performance panel:** LCP, long tasks during ball bursts.
- **Playwright trace** (`pnpm test:e2e --trace on`, then `npx playwright show-trace`): replay a failed E2E run step by step.

### 3.4 Debug switches

| Switch | Where | Effect |
|---|---|---|
| `LOG_LEVEL=debug` | Server env | Verbose server logs |
| `AI_ENABLED=false` | Server env | All agents use templates; isolates AI from other bugs |
| `POST /api/matches/demo/simulate {"action":"pause"}` | Admin | Freeze the match (auto-resumes after 60 s) |
| `{"action":"step"}` / `{"action":"force","wicket":true}` | Admin | Produce exactly the event you need |
| `{"action":"speed","intervalMs":1000}` | Admin | Faster overs to reach an over end |
| `localStorage.kbDebug = '1'` | Browser | Client WS and store logs |
| `?state=empty` / `?state=error` | Web dev build | Force panel states (PLAN 4.2) |

---

## 4. Local setup problems

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| `Invalid environment: JWT_SECRET` at start | Missing or < 32 chars | Error names the variable | Generate with `openssl rand -base64 48` (SETUP §5.2) |
| `ECONNREFUSED 127.0.0.1:5432` / `:6379` | Docker not running | `docker compose ps` | Start Docker Desktop; `docker compose up -d postgres redis` |
| `role "krikbuzz_app" does not exist` | Volume created before `init.sql` | `docker compose exec postgres psql -U postgres -c '\du'` | ⚠ `docker compose down -v` then up (deletes local data) |
| `permission denied for table …` | Migrations not run or grants missing | `pnpm db:migrate` output | Re-run migrations; check the grants migration |
| `Cannot find module '@krikbuzz/shared'` | Shared package not built | `ls packages/shared/dist` | `pnpm --filter @krikbuzz/shared build` (`pnpm dev` does it first) |
| `pnpm: command not found` | Corepack off in this shell | `corepack --version` | `corepack enable` |
| Port 3000 in use | Old dev server | `lsof -i :3000` | Stop that process |
| Page loads, no balls | Simulator not leader (Redis-less dev uses in-process election) | Logs for `leader_acquired` | Check `BALL_INTERVAL_MS`, restart `pnpm dev`; check `match_state` exists (`pnpm seed`) |
| `drizzle-kit` says schema drift | `schema.ts` edited without a migration | `pnpm db:generate` shows a diff | Generate, review the SQL, migrate |
| Every AI line is a template locally | No Claude credential | `ant auth status` | `ant auth login` (or set `ANTHROPIC_API_KEY`); check `AI_ENABLED` |

---

## 5. Auth and permissions

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| 401 right after login | Token not sent; wrong header format | Network tab: `Authorization: Bearer <token>` present? | Use `lib/api.ts`; don't build headers by hand |
| 401 on every request after deploy | `JWT_SECRET` changed without `JWT_SECRET_PREVIOUS` | Deploy diff of variables | Expected (everyone signs in again); for planned rotations follow AUTHENTICATION §14 |
| 401 for one user only | `token_version` bumped (password change / sign out everywhere) or account deleted | `SELECT token_version FROM users WHERE id=…` vs token `ver` | Expected; sign in again |
| 401 "expired" sooner than 24 h | Client clock wrong or token older than thought | Decode `exp` locally | Client clears tokens expiring within 60 s by design |
| Fan gets 200 on an admin route | Middleware missing on a route | `grep -n "simulate\|/api/admin" apps/server/src/http/app.ts` | Mount under the guarded subtree (AUTHENTICATION §7.2); add the 403 contract test first |
| Admin gets 403 | Email not in `ADMIN_EMAILS` at signup and seed not rerun; email typo/case | `SELECT role FROM users WHERE email='…'` | Fix `ADMIN_EMAILS`, redeploy (seed promotes), or `pnpm seed:admin <email>` |
| Signup returns `role: "admin"` for a random user | **S1.** Role taken from input | Signup contract test | Body schema must `.strip()`; insert must not name `role` |
| Login 401 for a correct password | Password stored before the SHA-256 pre-hash change; NFKC differences | Hash created date vs deploy | Never change hashing without a migration path; re-hash on next successful login only works if compare still succeeds |
| 429 on login during testing | Per-IP (10/min) or per-email (20/15 min) limit | `RateLimit-Remaining`, `Retry-After` | Wait; in tests use unique emails and the test env limits |
| All requests look like one IP (everyone rate limited together) | `trust proxy` wrong | Log `req.ip` once on production | Set the exact proxy hop count (ARCHITECTURE §13.1) |
| No "Continue with Google" button | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` not both set | `curl $URL/api/auth/providers` → `{"google":false}` | Set both on the host (AUTHENTICATION §18.1) and redeploy |
| Google shows `redirect_uri_mismatch` | The OAuth client lacks `PUBLIC_ORIGIN` + `/api/auth/google/callback` | Compare `PUBLIC_ORIGIN` with the client's Authorised redirect URIs | Add the exact URI (scheme, host, no trailing slash) |
| Back on `/login?error=google_failed` after consenting | State cookie missing (other browser, blocked cookies, >10 min) or the token exchange failed (wrong secret) | Server log around the callback; is `kb_google_state` sent to `/api/auth/google/callback`? | Start again from the same browser; check the client secret |
| `/login?error=google_email_taken` | A password account already has that email (no automatic linking, AUTHENTICATION D11) | `SELECT google_sub IS NULL FROM users WHERE email='…'` | Sign in with the password |
| `INVALID_TWO_FACTOR_CODE` with a code that looks right | Phone clock more than ~30 s off, or the code was already used | Phone's automatic time setting | Turn on automatic time; wait for the next code |
| A fan lost their phone and every recovery code | — | `SELECT totp_enabled_at FROM users WHERE email='…'` | After confirming identity out of band, an operator turns it off: `UPDATE users SET totp_secret=NULL, totp_pending_secret=NULL, totp_enabled_at=NULL, totp_last_step=NULL, totp_recovery_hashes='{}', token_version=token_version+1 WHERE email='…';` |
| Two-step codes stop working for everyone after a secret rotation | `JWT_SECRET` changed without `JWT_SECRET_PREVIOUS`, so sealed authenticator secrets can't be opened (`totp_secret_unreadable` in logs) | Log search | Put the old secret back as `JWT_SECRET_PREVIOUS` (AUTHENTICATION §19.3) |

---

## 6. Realtime feed (WebSocket)

### 6.1 Playbook

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| Can't connect at all in production | Edge not upgrading, wrong scheme or path | `wscat -c "wss://<domain>/ws?matchId=demo"`; browser shows status 101? | Use `wss://` and `/ws`; on nginx add the `Upgrade`/`Connection` headers (SETUP §4.3) |
| Closed immediately with 4400 | Bad query (`since=-1`, missing `matchId`, `types=foo`) | Close reason text | Fix the client URL (API §5.1) |
| Closed with 4404 | Unknown match id | `GET /api/matches` | Use `demo` |
| Closed with 4008 | Client too slow (> 1 MB buffered) | `ws_close` log with `bufferedAmount` | Client is backgrounded or on a bad network; it should reconnect with `since`. If it happens to healthy clients, see §16 |
| Closed with 1009 | Client sent a frame > 1 KB | Client code | Clients only send `ping` |
| Closed with 1001 on deploy | Graceful shutdown | Deploy time | Expected; client reconnects and replays |
| Connection drops every ~60 s | Proxy idle timeout shorter than heartbeat | Close timing | Heartbeat is 25 s; raise proxy read timeout (nginx `proxy_read_timeout 1h`) |
| Missed ball (gap) after reconnect | Client didn't send `since=lastSeq`, or replay/buffer race | WS URL on reconnect; client `lastSeq` | Client must reconnect with `since`; server: subscribe-then-replay order (ARCHITECTURE §7.2) and the race test (TESTING §6.4) |
| Duplicate ball | Client dedupe missing or buffer drained without `seq > lastSent` | Frames with the same `seq` | Fix both: client ignores `seq ≤ lastSeq`; server filters on drain |
| Balls out of order | Client applying replay and live in parallel; gap-fill race | Frame order vs store order | Apply in one queue; `fillGap` awaits before applying newer balls |
| Clients on one instance stop getting balls; the other is fine | Redis subscriber disconnected on that instance | Logs `bus_disconnected`; details `dependencies.redis` | Hub should fall back to polling Postgres every 1 s; check that fallback, then Redis §12 |
| Bus seq jumps (gap guard logs `bus_gap`) | Publish lost after commit | Logs around that `seq` | Expected occasionally; the gap guard fills from Postgres. Frequent → investigate Redis |
| Personal `prediction_result` not arriving | Socket opened without `token`, or token invalid (treated as anonymous) | WS URL has `token=`? | Reconnect with the token after sign-in (AUTHENTICATION §11) |
| `snapshot` instead of replay | Client connected without `since` | URL | Send `since` once `lastSeq` > 0 |

### 6.2 Find where a ball went missing

```sql
-- 1. Was it committed? (ground truth)
SELECT seq, display, created_at FROM balls WHERE match_id = 'demo' AND seq BETWEEN 1840 AND 1845 ORDER BY seq;
```

```bash
# 2. Was it published, and by whom?
railway logs | grep '"seq":1843' | jq '{msg, instanceId, ts}'
```

3. Did the socket get it? Browser Network → WS → frames, or `load-ws.ts` per-client report.
4. Did the store apply it? `localStorage.kbDebug='1'` logs `apply seq=1843`.

The first step where it's absent is the layer with the bug.

---

## 7. Simulator and leader election

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| No new balls, `lastBallAgeMs` growing | Leader crashed or stuck; paused by admin; Postgres down | Details `leader`; logs `leader_*`, `sim_paused`; `dependencies` | Paused auto-resumes in 60 s. Otherwise runbook §17.1 |
| Two instances both think they're leader | Redis lock expired during a stall | Logs show `NotLeader` on one | Expected and safe: the Postgres epoch fence rejects the old leader's writes. If you ever see two balls with the same `seq` or a gap, that is an **S1** fencing bug |
| Leader flaps every few seconds | Renew failing (Redis latency > 3 s, clock issues, event loop blocked) | Logs `leader_renew_failed`; event loop lag metric | Fix Redis latency or the blocking code; renew is every 1 s with an 8 s TTL |
| Balls arrive in bursts | Drift-free scheduler catching up after a stall | Intervals between `created_at` | Expected after a stall; look for what blocked the event loop (§16) |
| Same bowler two overs in a row | Roster rotation bug | Query `bowler_id` by over | Unit test in `roster.ts` first |
| Score impossible (e.g. 11 wickets) | Engine bug, or `match_state` drifted from `balls` | §11.3 "recompute snapshot" query | Fix `applyBall` with a failing test; recompute `match_state` from `balls` |
| Game didn't roll over after the chase | `game_end` not emitted for mid-over finish | Last balls of the game | Engine test "chase won mid-over" |
| Admin control returns 503 `SIMULATOR_UNAVAILABLE` | No leader replied on `sim:control` within 2 s | Is there a leader? Redis up? | Fix leadership first |

---

## 8. Predictions and leaderboard

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| 409 `OVER_LOCKED` though the fan clicked early | The over's first ball committed before the insert | `created_at` of the attempt (logs) vs the ball's `created_at` | Expected: the lock is correct by design. UI should switch the card to "Locked" on the `prediction_window` message; check the client handled it |
| Prediction accepted after the over started | **S1.** Insert not using the `FOR SHARE` CTE, or `last_ball_over` not updated in the ball transaction | DATABASE §5.3 SQL in `repo.ts`; ball tx updates `last_ball_over` | Restore the statement; run the 50-way race test |
| 409 `PREDICTION_EXISTS` unexpectedly | Double submit from UI | Two requests in Network tab | Disable the button while pending |
| Points missing after an over | Scoring step skipped; prediction voided by innings end | `SELECT status, points FROM predictions WHERE …` | Check `over_end` handling in the writer; voids happen on all-out mid-over by design |
| Leaderboard differs from expected | Redis projection stale or double-applied | Compare ZSET with §5.4 SQL (§11.3) | ⚠ Delete `lb:demo:*` keys; the next read rebuilds from Postgres. Then find why: `applied` marker missing? |
| Leaderboard empty after Redis restart | Projection not rebuilt | Key exists? | Rebuild on missing key is automatic; if not, check `rebuild()` wiring |
| "You" row missing | No scored prediction yet in scope, or anonymous request | `me` only when signed in and scored | Expected |

---

## 9. Chat and moderation

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| 429 after fewer than 5 messages | Blocked attempts count toward the limit (by design); two tabs | `RateLimit-Remaining` header | Expected; show the countdown |
| Limit not enforced across instances | Limiter not on shared Redis (dev in-memory) | `REDIS_URL` set in prod? | Use the Redis limiter in production |
| Harmless cricket line blocked (e.g. "filthy cover drive") | Local filter over-matching, or moderator prompt | Response `details.category`; `moderation_source` on the row | Add to the cricket allow-list or moderation fixtures; prompt changes need a new prompt version and eval (AGENTS Part B) |
| Abuse got through | Obfuscation not normalised; moderator timed out (`llm_async`) and re-check not yet done | Row `moderation_source`; re-check queue | Add the case to fixtures first; check re-check queue depth |
| Message appears then disappears | Async re-check removed it (`chat_removed`) | Row `status = 'removed'` | Expected path when the moderator was slow |
| Chat POST slow (~1.5 s) | Moderator call latency | `llm_call` `latencyMs` for `moderator` | Expected cap is 1.5 s; beyond that the async path kicks in |
| HTML shows as markup or runs | **S1** if it runs. Rendering with `dangerouslySetInnerHTML` | Lint rule | Render as text only |
| Names show "Deleted fan" | Author deleted their account | `user_id IS NULL` | Expected (AUTHENTICATION §8.4) |

---

## 10. AI agents and Claude

### 10.1 Read the `llm_call` line first

`outcome` tells you which branch ran (AGENTS §8):

| `outcome` | Meaning | Next step |
|---|---|---|
| `llm` | Model answer passed checks | If it's still wrong, it's a prompt/eval issue: add a fixture |
| `template` | Fallback used | Look at the paired reason (`verifier_fail`, `timeout`, …) |
| `verifier_fail` | Model wrote an unsupported number or name | Log shows `offending` tokens; usually fine (template shown). Rising rate → prompt version + eval |
| `timeout` | Over the agent's budget | `latencyMs`; check effort setting and Claude status |
| `refused` | `stop_reason: refusal` even after server-side fallback | Check the input for odd content; add to fixtures |
| `invalid_output` | Structured output missing/invalid | Schema mismatch between zod and prompt; `max_tokens` too low |
| `budget` | Daily budget spent | Expected; resets midnight IST (§17.4 if surprising) |
| `breaker_open` | 5 consecutive failures | Find the underlying error in earlier lines |
| `disabled` | `AI_ENABLED=false` or no credential | Intended? |

### 10.2 API errors

| Error | Cause | Fix |
|---|---|---|
| 400 mentioning `temperature`, `top_p`, `top_k` | Sampling parameter sent | Remove it (AGENTS §3); the gateway test should have caught this |
| 400 about `thinking` / `budget_tokens` | Disabled thinking or a budget sent to Opus 5.5 | Remove; control with `output_config.effort` |
| 400 about `tool_choice` | Forced `any`/`tool` | Use `auto` + strict tools |
| 400 about assistant prefill | Last message is `assistant` | Use structured outputs instead |
| 401 `authentication_error` | Bad/missing key in prod; expired `ant` sign-in locally | Prod: check the host secret; local: `ant auth login` |
| 403 / `permission_error` | Key lacks access to the model or workspace | Console: workspace and key settings |
| 404 `not_found_error` on model | Model id typo in `AI_MODEL_*` | Use exactly `claude-opus-5-5` |
| 429 `rate_limit_error` | Org rate limit | Hot paths fall back; reduce concurrency (commentator queue is 4) or request a higher limit |
| 529 `overloaded_error` / 5xx | Provider-side | Breaker and templates handle it; background agents retry |
| `credit balance is too low` | Console org out of credit | Add credit under Billing; set a spend limit (SETUP §9) |
| `stop_reason: max_tokens` | `max_tokens` too low (thinking counts) | Keep ≥ the AGENTS §3 values |

### 10.3 Ask the match

| Symptom | Check | Fix |
|---|---|---|
| Refuses a fair question | Planner called `cannot_answer`? (log) | Add the question to `eval-ask`; adjust prompt in a new version |
| Answer number differs from scorecard | `asOfSeq` older than the scorecard (answers are snapshots), or cache hit | Compare `asOfSeq` with `lastSeq`; 10 s cache by design |
| 503 `AI_UNAVAILABLE` | Breaker open / Claude down and no single-tool template | Expected during outage |
| Tool error "no such player" | Name not in the 22-player roster | Expected for other players |
| Slow (> 4 s) | Number of tool rounds in logs | Planner should stop when facts suffice; check `effort: low` |

### 10.4 Commentary

- **Commentary lines missing entirely:** no sockets connected (gate), budget spent, or the commentator isn't running on the leader. Check `commentary_source` on recent balls.
- **Commentary arrives for the wrong ball:** it carries `seq`; the client must match it by `seq`, not "latest row".
- **Balls slow when AI is slow:** **S1**. Something awaits the commentator in the tick. Fan-out must never wait on Claude (AGENTS §1.3).

---

## 11. Database

### 11.1 Playbook

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| `23505` unique violation surfacing as 500 | Service not mapping the code | Stack trace | Map to the documented 409 (`pgCode()` helper) |
| `23514` check violation from the ball writer | Engine produced an invalid ball | The row values in the error | Engine bug; the constraint did its job. Fix the engine with a test |
| `57014` statement timeout | Slow query (> 5 s app, > 2 s AI) | `pg_stat_statements` | `EXPLAIN ANALYZE`; add/fix index per DATABASE §4.8 |
| `55P03` lock timeout | Lock wait > 2 s (lock order violated) | `pg_locks` query below | Keep lock order: matches → match_state → predictions → balls |
| `40P01` deadlock | Two transactions locking in different orders | Postgres log names both statements | Same as above |
| `remaining connection slots are reserved` | Pool too large × instances, or leaked clients | `SELECT count(*) FROM pg_stat_activity` | Pools per instance: app 10, ai 3, leader 1 (DATABASE §8.2); find leaks (unreleased client in a transaction) |
| `idle in transaction` sessions | Code awaited something slow inside a transaction | `pg_stat_activity` state | Never call Claude, Redis or the network inside a DB transaction |
| `42501` permission denied | Wrong role for the query (AI tools on `krikbuzz_ai_ro`) | Which pool was used | Use the right pool; don't widen grants |
| Disk filling | Ledger growth | `pg_database_size` | Plan ≥ 2 GB or enable retention (DATABASE §9.3) |

### 11.2 Diagnostic queries (read-only)

```sql
-- Who is connected and what are they doing?
SELECT pid, usename, state, now() - query_start AS running, left(query, 80)
FROM pg_stat_activity WHERE datname = current_database() ORDER BY running DESC NULLS LAST;

-- Who is waiting on whom?
SELECT w.pid AS waiting, b.pid AS blocking, left(w.query, 60) AS waiting_query, left(b.query, 60) AS blocking_query
FROM pg_stat_activity w JOIN pg_stat_activity b ON b.pid = ANY(pg_blocking_pids(w.pid));

-- Slowest statements
SELECT calls, round(mean_exec_time::numeric, 1) AS mean_ms, left(query, 80)
FROM pg_stat_statements ORDER BY mean_exec_time DESC LIMIT 10;

-- Size
SELECT pg_size_pretty(pg_database_size(current_database())),
       pg_size_pretty(pg_total_relation_size('balls')) AS balls;
```

### 11.3 Data consistency checks

```sql
-- Seq contiguity: any gaps in the ledger?
SELECT seq + 1 AS missing_from FROM balls b
WHERE match_id = 'demo' AND NOT EXISTS (SELECT 1 FROM balls n WHERE n.match_id = b.match_id AND n.seq = b.seq + 1)
  AND seq < (SELECT last_seq FROM matches WHERE id = 'demo');

-- Snapshot vs ledger (current game and innings)
SELECT s.runs AS snapshot_runs, sum(b.runs_bat + b.extra_runs) AS ledger_runs
FROM match_state s JOIN balls b ON b.match_id = s.match_id AND b.game_no = s.game_no AND b.innings = s.innings
WHERE s.match_id = 'demo' GROUP BY s.runs;

-- Any prediction accepted after its over started? (must be zero rows)
SELECT p.id FROM predictions p
JOIN LATERAL (SELECT min(created_at) AS first_ball FROM balls b
              WHERE b.match_id = p.match_id AND b.game_no = p.game_no AND b.innings = p.innings AND b.over = p.over) f ON true
WHERE f.first_ball IS NOT NULL AND p.created_at >= f.first_ball;
```

Column names follow DATABASE.md §4; adjust if the schema evolves. A snapshot/ledger mismatch is an
**S1**. For the prediction query, remember `created_at` is each transaction's *start* time
(`now()`): a prediction can legitimately start after the ball's transaction started yet commit
before that transaction took the `match_state` lock. Rows within ~1 s of the first ball need
checking against logs before calling it a bug; anything later is an **S1**.

---

## 12. Redis

### 12.1 Playbook

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| `ECONNREFUSED` / `ETIMEDOUT` | Redis down or wrong URL | `redis-cli -u "$REDIS_URL" ping` | Restore; the app degrades by design (advisory lock, polling, in-memory limits) |
| Pub/sub silent, commands work | Subscriber connection dropped | Logs `bus_disconnected` | ioredis reconnects; hubs poll meanwhile. Use a separate connection for subscribe |
| `NOSCRIPT` | Script cache flushed (restart) | Error text | Loader must fall back from `EVALSHA` to `EVAL` |
| `OOM command not allowed` | Memory limit | `INFO memory` | Keys must have TTLs (rate limits, budgets); leaderboard is small |
| Rate limits never reset | Window key without `PEXPIRE` | `TTL rl:chat:<user>` | The Lua script sets expiry; fix if missing |

### 12.2 Inspecting keys

```bash
redis-cli -u "$REDIS_URL" --scan --pattern 'sim:*'
```

```bash
redis-cli -u "$REDIS_URL" GET sim:leader:demo
```

```bash
redis-cli -u "$REDIS_URL" ZREVRANGE lb:demo:all 0 9 WITHSCORES
```

```bash
redis-cli -u "$REDIS_URL" --scan --pattern 'llm:*'
```

Use `--scan`, never `KEYS *`, on production.

---

## 13. Frontend, PWA, push and voice

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| Hydration mismatch warning | Server render uses time/random/`localStorage` | Console names the component | Render those parts client-only (`useEffect`) |
| Score header not updating while WS frames arrive | Store not subscribed; selector returns new object each time | React DevTools; Zustand selector | Use stable selectors; `shallow` compare |
| UI janky during bursts (replay of hundreds of balls) | Rendering each ball synchronously | Performance panel long tasks | Batch replay into one store update; virtualise the feed |
| "Reconnecting" forever | Backoff not resetting; `online` event not handled | Console with `kbDebug` | Reset attempts on open; reconnect on `online`/`visibilitychange` |
| Raw hex or a non-Phosphor icon in a component | Lint rule not run | `pnpm lint` | Use tokens and `Icon.tsx` (DESIGN.md) |
| Theme flashes on load | Theme applied after hydration | First paint | Set `data-theme` in an inline nonce'd script in `<head>` from `localStorage` |
| CSP blocks something | Third-party script or inline script without nonce | Console CSP report | Don't add third-party scripts; use the nonce |
| Offline scorecard missing | No over end since install; IndexedDB blocked (private mode) | Application → IndexedDB | Expected before the first over end |
| Old app version after deploy | Service worker serving cached shell | Application → Service Workers | New SW activates on next load; "Update available" prompt; never cache API/WS responses |
| Push permission prompt never shows | Not triggered by a user gesture; iPhone not installed to home screen | Browser rules | Ask from the toggle click; iPhone needs the PWA installed |
| Push subscribed but nothing arrives | VAPID keys mismatch between deploys; subscription deleted after 410 | `push_subscriptions` row exists?; logs `push_send` | Keep the same VAPID pair across deploys; resubscribe |
| Mic button missing | Browser lacks `SpeechRecognition` (e.g. Firefox) | `voiceSupported()` | Expected (hidden when unsupported) |
| Voice transcribes wrong language | `lang` not `en-IN` | `lib/voice.ts` | Set `en-IN` |
| axe violation in CI | Missing label, contrast | The axe report names the node | Fix per DESIGN Accessibility; never disable the rule |

---

## 14. Deployment and production

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| Build fails on Railway | Lockfile out of date; missing build step for shared | Build log | `pnpm install` locally, commit `pnpm-lock.yaml`; build order in root `build` script |
| Pre-deploy migration fails | `DATABASE_MIGRATE_URL` missing or pooled; migration needs a lock held by the app | Deploy log | Set the direct admin URL; write migrations that don't take long exclusive locks |
| Deploy succeeds, health check fails | App listening on wrong port or crashing on env validation | `railway logs` first 30 lines | Listen on `PORT`; fix the named variable |
| `/api/health` fine, pages 502 | Next handler failing (missing `.next` in image) | Logs | Ensure the Dockerfile copies the build output |
| Works on one replica, not the other | Variable set on one service only; different image | `railway status` | Variables at service level, both replicas share them |
| Sleeping app / first request slow | Plan that idles | Host plan | Use an always-on plan (SETUP §7.1); simulator needs it |
| Wrong client IPs / everyone rate limited | `trust proxy` | §5 | Exact hop count |
| CORS errors | `PUBLIC_ORIGIN` mismatch (e.g. custom domain added) | Response headers | Update `PUBLIC_ORIGIN` |
| Bundle contains a secret (CI fails) | Server-only env referenced in client code or `NEXT_PUBLIC_` prefix | CI grep output | Move to server; rotate the leaked secret immediately |

Rollback: redeploy the previous successful deployment from the Railway dashboard. Migrations are
forward-only and additive, so the previous image runs on the newer schema; never write a
migration that breaks the previous release.

---

## 15. Tests and CI

| Symptom | Likely cause | Fix |
|---|---|---|
| Test passes alone, fails in the suite | Shared rows or Redis keys | Schema-per-file and key prefix (TESTING §3.4) |
| Flaky realtime test | Real timers or waiting on time | `TestClock`, `sim.step()`, `waitFor(seq)` |
| Race test passes locally, fails in CI | Real race exposed by CI's different timing | Treat as a real bug until proven otherwise |
| Contract test fails on extra key | Response leaked a field | Fix the mapper (`toPublicUser`, ball mapper); never loosen `expectExactKeys` |
| E2E fails only in CI | Fonts/viewport/timing | Open the Playwright trace artifact |
| `pnpm audit` fails | New high-severity advisory | Upgrade; if no fix exists, document and pin with an expiry date |
| gitleaks fails | A secret committed | Remove it, **rotate the secret**, then rewrite history only if the user agrees |
| Recorded AI tests fail after SDK bump | Response shape changed | Read the SDK changelog; refresh recordings from a live eval (costs money: ask first) |

---

## 16. Performance

| Symptom | Check | Typical fix |
|---|---|---|
| Fan-out p99 rising | `fanoutMs` in details; sockets per instance | Stringify once per message; no `await` in the fan-out loop; check for a slow-consumer storm |
| Event loop lag | `perf_hooks.monitorEventLoopDelay` metric; CPU profile (`node --cpu-prof`) | Move heavy work off the tick: bcrypt (thread pool), big JSON, replay pages |
| Replay slow | Query plan for `ballsSince` | PK range scan; page size 500 with backpressure |
| Memory growth | Heap snapshots 10 min apart | Unbounded maps (sockets per user, buffers per connection, re-check queue): all must be bounded and cleaned on close |
| Login slow under load | bcrypt and `UV_THREADPOOL_SIZE` | Set 8; keep cost 12 |
| Load test client is the bottleneck | Client CPU in the report | Use a larger VM or two; don't report those numbers |

---

## 17. Incident runbooks

### 17.1 Match stopped (ball age alert)

1. `GET /api/health/details`: note `leader`, `lastBallAgeMs`, `dependencies`.
2. Paused by an admin? It resumes within 60 s; or `{"action":"resume"}`.
3. Postgres down → §11; Redis down → the advisory-lock fallback should keep bowling; if not, restart one instance.
4. Leader stuck: ⚠ `redis-cli DEL sim:leader:demo` to force re-election (safe: the epoch fence prevents double writes).
5. Still stuck: ⚠ restart the leader instance from the host dashboard.
6. Confirm with `wscat` that balls flow; run `pnpm smoke`; check §11.3 seq-gap query.

### 17.2 Feed gaps reported by fans

1. Seq-gap query (§11.3). Gaps in the ledger → **S1** writer/fencing bug.
2. No ledger gaps → client or hub. Reproduce with `pnpm load:ws --reconnect-every 10`.
3. Check `bus_gap` and `bus_disconnected` logs around the time.

### 17.3 Claude failing

1. `llm.breaker` open? Find the error class in `llm_call` lines.
2. Credentials/credit (401, "credit balance") → fix in Console / secret store.
3. Provider issue (5xx/529) → wait; templates are serving fans.
4. To stop all calls: ⚠ set `AI_ENABLED=false` and redeploy. Fans keep template commentary and local moderation.

### 17.4 Unexpected AI spend

1. Anthropic Console usage by day; `llm_call` counts per agent.
2. Commentator running with no fans? Check the connected-fan gate (sockets counted across instances).
3. Lower `AI_BUDGET_*` or set `AI_ENABLED=false` until fixed; the model stays Opus 5.5 per the recorded decision (AGENTS §10) unless the user decides otherwise.

### 17.5 Suspected account abuse or credential stuffing

1. Count `auth_login_failed` per minute and per `emailHash`.
2. Rate limits should be returning 429; confirm `trust proxy` gives real IPs.
3. Affected user: they can "sign out everywhere"; an admin can delete an abusive fan account.
4. Secret leak suspected: rotate `JWT_SECRET` without a previous secret (everyone signs in again).

### 17.6 Database nearly full

1. Size queries (§11.2).
2. ⚠ Enable the retention job (DATABASE §9.3) or upgrade the plan.

---

## 18. After the fix

- [ ] Failing test added at the lowest layer, now passing
- [ ] Root cause in the commit message (`fix(ws): drain buffer with seq > lastSent (test: …)`)
- [ ] Doc updated if the behaviour or a limit changed (same commit)
- [ ] README changelog line; Known limits if it can't be fully fixed yet
- [ ] Verified on the environment where it was reported (smoke suite on production)
- [ ] New troubleshooting row added here if the symptom could recur
