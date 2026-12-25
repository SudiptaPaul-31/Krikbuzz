# Krikbuzz Live — Implementation Plan

A step-by-step build plan from an empty folder to a submitted, monitored production app. Every
task points at the document section it implements, says exactly which files it creates, and ends
with a **Done when** check that can be verified, not judged.

Sources of truth: [PRD.md](PRD.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [DATABASE.md](DATABASE.md) ·
[API.md](API.md) · [AGENTS.md](AGENTS.md) · [DESIGN.md](DESIGN.md). Commands and config files for
P0 and the deploy tasks are in [SETUP.md](SETUP.md); how to build each feature, layer by layer, is
in [FEATURES.md](FEATURES.md); how each is tested and QA'd is in [TESTING.md](TESTING.md). If this plan disagrees with them,
they win and this plan is corrected.

---

## 1. How to use this plan

- Work through tasks **in order of their IDs** unless §3 says two can run in parallel.
- A task is finished only when its **Done when** line is true and its tests pass in CI.
- One task ≈ one to three commits, using the commit message given (Conventional Commits). After each task: commit and push to GitHub. Messages never include the task number or a co-author line.
- At the end of each day: deploy, run the day's **gate** (§4), update the README Progress table and changelog, and tick the task boxes here.
- If a day slips, apply the **cut lines** in §6 instead of working past midnight.

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done.

### Priorities (PRD §1)

When two things compete for time: **contract exactness → realtime correctness → prediction
correctness → AI grounding → UX polish → bonus.** A feature that breaks a contract test costs more
points than it earns.

---

## 2. Timeline at a glance

| Day | Date | Phase | Outcome | Points at stake |
|---|---|---|---|---|
| 1 | Mon 21 Dec | P0 Foundation | Repo, CI, schema, auth, deployed health check | Auth 10, Engineering |
| 2 | Tue 22 Dec | P1 Live core | Simulator, `/balls`, WebSocket replay, 50-client test passes | Live feed 12, Realtime 20 |
| 3 | Wed 23 Dec | P2 Predictions + chat | Race-safe predictions, leaderboard, rate-limited chat | Predictions 15, Chat 10 |
| 4 | Thu 24 Dec | P3 AI | Claude gateway, commentary, moderation, Ask, summary, evals | AI 18 |
| 5 | Fri 25 Dec | P4 Product + scale-out | Full mobile UI, accessibility, 2 instances via Redis | Engineering 15, G1 |
| 6 | Sat 26 Dec | P5 Bonus + hardening | PWA, push, voice, E2E, 1,000-client load test, security pass | Bonus +30 |
| 7 | Sun 27 Dec | P6 Ship | Freeze 4 PM, docs and results, submit by 8 PM IST | All |
| 8+ | 28 Dec – 31 Jan | P7 Operate | Live link stays green unattended | Uptime rule |

---

## 3. Dependency map

```mermaid
flowchart LR
  P0a["0.1–0.4 scaffold"] --> P0b["0.5 schema"] --> P0c["0.6 auth"] --> P0d["0.8 deploy"]
  P0a --> P0e["0.7 CI"]
  P0b --> P1a["1.1 scoring engine"] --> P1b["1.3 ball writer"] --> P1c["1.4 simulator"]
  P1c --> P1d["1.7 WS hub"] --> P1e["1.9 load test"]
  P1b --> P2a["2.1 predictions"] --> P2b["2.3 leaderboard"]
  P0c --> P2c["2.5 chat"]
  P2c --> P3b["3.5 moderator"]
  P3a["3.1 gateway + 3.2 verifier"] --> P3c["3.4 commentator"] & P3b & P3d["3.6 Ask"] & P3e["3.7 summary"]
  P1d --> P4a["4.1 UI"]
  P1d --> P4b["4.5 two instances"]
  P4a --> P5a["5.x bonus"]
```

**Critical path:** 0.1 → 0.5 → 1.1 → 1.3 → 1.4 → 1.7 → 1.9. Everything that scores realtime
points sits on it, so nothing else starts on Day 2 until 1.7 works.

**Safe to run in parallel** (separate files, no shared state): 0.4 (web scaffold) with 0.5–0.6;
1.10 (minimal UI) with 1.8 (realtime tests); 2.5 (chat) with 2.1–2.3; 3.6 (Ask) with 3.4/3.5;
4.1 (UI) with 4.5 (scale-out); 5.1–5.3 (bonus features) with each other.

---

## 4. Daily gates

Run at the end of each day against the **live URL**. A failed gate is fixed before new work starts.

| Day | Gate |
|---|---|
| 1 | `curl /api/health` → exactly `{"status":"ok"}`; signup with a new email → 201; fan on an admin route → 403; CI green |
| 2 | Match is bowling unattended; `wscat …/ws?matchId=demo&since=0` streams; `load-ws.ts` 50 clients × 5 min → missed 0, duplicates 0, p99 < 300 ms |
| 3 | Predict-after-first-ball → 409; duplicate → 409; leaderboard updates after an over; 7 chats in 1 s → 5 × 201 + 2 × 429 |
| 4 | Commentary appears without slowing balls (fan-out p99 unchanged with AI on vs off); `eval-ask` ≥ 19/20 with 0 invented numbers |
| 5 | Two instances: a client on each receives identical seqs; killing the leader resumes the match within 10 s with no gaps; axe = 0 violations |
| 6 | 1,000-client load test recorded; PWA offline scorecard works; push arrives on a forced wicket; E2E green |
| 7 | Submission checklist (§11) fully ticked from a private window on mobile data |

---

## 5. Phases and tasks

### P0 — Foundation (Day 1, Mon 21 Dec)

**Goal:** a public URL that passes the auth contract, with CI and the full schema in place.

#### [x] 0.1 Repository and monorepo scaffold
- **Implements:** ARCHITECTURE §4, §5.1; PRD §17 (repo created after 21 Dec).
- **Steps:**
  1. Create the **public** GitHub repo `SudiptaPaul-31/Krikbuzz`; `git init`; first commit is the docs folder as-is.
  2. Add `pnpm-workspace.yaml` (`apps/*`, `packages/*`), root `package.json` scripts (`dev`, `build`, `lint`, `typecheck`, `test`, `test:e2e`, `db:migrate`, `seed`, `eval:ai`), `.nvmrc` (22), `tsconfig.base.json` (`strict`, ESM, `noUncheckedIndexedAccess`).
  3. ESLint flat config with `typescript-eslint` and `eslint-plugin-boundaries` encoding ARCHITECTURE §5.3; Prettier.
  4. `.gitignore` (`.env`, `node_modules`, `.next`, `dist`), `.env.example` with every variable from ARCHITECTURE §15 and AGENTS §11.
- **Files:** root config files above.
- **Done when:** `pnpm install && pnpm lint && pnpm typecheck` succeed on an empty workspace.
- **Commit:** `chore: scaffold pnpm monorepo with strict TypeScript and lint boundaries`

#### [x] 0.2 Shared package skeleton
- **Implements:** ARCHITECTURE §5.1 `packages/shared`; API §2.3, §6.
- **Steps:**
  1. `packages/shared` with tsup build to ESM + types.
  2. `schemas/common.ts`: ids, `seq`, bucket enum, extra types, wicket kinds, the **error code enum** (all 19 codes from API §6) and the error envelope schema.
  3. `constants.ts`: chat 280, ask 300, rate windows, bucket ranges.
- **Done when:** both apps can import `@krikbuzz/shared` and a round-trip test parses the error envelope.
- **Commit:** `feat(shared): add common schemas, error codes and constants`

#### [x] 0.3 Server skeleton with health
- **Implements:** ARCHITECTURE §3.1, §5.2, §12.1; API §2, §4.1.
- **Steps:**
  1. `config/env.ts` (zod-parsed env; exit on invalid).
  2. `observability/logger.ts` (pino with redaction of `authorization`, `password`, `token`).
  3. `http/app.ts`: `helmet`, JSON limit 10 KB, 415 for non-JSON bodies, request id, `errors.ts` (`AppError`, final handler → envelope), `validate.ts`.
  4. `modules/health/routes.ts`: `GET /api/health` → `res.type('application/json').send('{"status":"ok"}')`.
  5. `main.ts`: one `http.Server`; Express for `/api/*`; Next handler for everything else; graceful `SIGTERM` stub. (Built with a placeholder web handler at `/`; the Next handler replaces it in 0.4, once `apps/web` exists.)
- **Tests:** contract test asserting the health body is byte-equal to `{"status":"ok"}`; unknown route → 404 envelope; bad JSON → 400 envelope.
- **Done when:** `pnpm dev` serves `/api/health` and the Next page on the same port. (The Next page arrived with 0.4; 0.3 shipped a placeholder at `/`.)
- **Commit:** `feat(server): bootstrap express with error envelope and exact health route`

#### [x] 0.4 Web skeleton with design tokens
- **Implements:** DESIGN.md tokens, typography, icons; ARCHITECTURE §14.3.
- **Steps:**
  1. Next.js App Router app in `apps/web`, Tailwind 4.
  2. `styles/tokens.css`: every DESIGN.md token as CSS variables under `[data-theme="night"]` and `[data-theme="day"]`; Tailwind theme maps to them.
  3. Archivo variable font via `next/font/local` (self-hosted from `@fontsource-variable/archivo`); `tabular-nums` on `body`.
  4. `components/ui/Icon.tsx` exporting only the 8 Phosphor icons; lint rule banning other icon imports.
  5. Placeholder routes: `/`, `/match/[id]`, `/login`, `/signup`, `/admin`, `/offline`.
- **Done when:** pages render in both themes with no raw hex values in components (`grep -r '#[0-9a-fA-F]\{6\}' apps/web/components` is empty). Also wires Next's handler into `apps/server` so one port serves pages and `/api/*`.
- **Commit:** `feat(web): add Next.js shell with DESIGN.md tokens, Archivo and icon set`

#### [x] 0.5 Database schema, migrations and seed
- **Implements:** DATABASE §4 (all DDL), §8.1 (roles), §9.1–9.2; ARCHITECTURE §6.
- **Steps:**
  1. `docker-compose.yml` with `postgres:16` and `redis:7` services.
  2. `db/schema.ts` in Drizzle mirroring DATABASE §4 exactly: tables, `CHECK`s, unique keys, partial and BRIN indexes, generated `total_runs`.
  3. Custom migration for `citext`, `bucket_for` / `bucket_rank` / `bucket_points`, `touch_updated_at` triggers, `fillfactor` and autovacuum settings, the three roles and grants.
  4. `db/client.ts` with the `app` and `ai` pools (and the dedicated `leader` client for later).
  5. `db/seed.ts`: 2 teams, 22 fictional players (5 bowlers each), the `demo` match and its `match_state`, demo fan, `ADMIN_EMAILS` promotion. Idempotent.
  6. `pnpm db:migrate`, `pnpm seed` scripts.
- **Tests:** migrations from zero + `drizzle-kit check`; constraint suite (each invalid ball combination → `23514`); bucket parity (SQL vs TS, runs 0–36); `krikbuzz_ai_ro` gets `42501` on `users`. (`bucketOf` / `pointsFor` were added to `packages/shared` here for the parity test.)
- **Done when:** a fresh database migrates and seeds twice in a row without error.
- **Commit:** `feat(db): add schema, constraints, roles and idempotent seed`

#### [x] 0.6 Auth module
- **Implements:** PRD M1, §13; API §2.4, §4.2; ARCHITECTURE §13.
- **Steps:**
  1. `redis/client.ts`, `redis/keys.ts`, `redis/scripts/rate-limit.lua`; `http/middleware/rate-limit.ts` (sliding window, `RateLimit-*` and `Retry-After` headers).
  2. `auth/passwords.ts` (bcrypt cost 12, dummy-hash compare for unknown emails), `auth/tokens.ts` (HS256, 24 h, `sub`, `role`).
  3. `require-auth.ts` (verify, reload user, 401) and `require-role.ts` (403).
  4. Routes: `POST /signup` (body schema strips `role`, `SIGNUP_RATE_LIMIT`), `POST /login` (10/min/IP, identical 401), `GET /me`.
- **Tests:** API §10 auth row: 201 shape, `role:"admin"` ignored, case-insensitive 409, identical 401 bodies, 401 without token, 403 for a fan on an admin-only test route, 429 + `Retry-After`.
- **Done when:** all auth contract tests pass against Docker Postgres and Redis.
- **Notes:** the Lua script lives in `redis/rate-limit.ts` (a `.lua` file isn't bundled by tsup); the per-account login limit (20 / 15 min) and `ver`/`iss`/`aud` claims came in here because they were cheap; startup waits up to 3 s for Redis so early requests don't drop to the in-memory fallback. Also fixed the seed from 0.5: it now hashes the demo fan's password with the same function as signup (moved its CLI to `src/seed-cli.ts`), so the demo login works.
- **Commit:** `feat(auth): add signup, login and role guards with Redis rate limits`

#### [x] 0.7 Continuous integration
- **Implements:** ARCHITECTURE §18.2; PRD §14.
- **Steps:** `.github/workflows/ci.yml`: install → lint → typecheck → unit → contract (Postgres + Redis service containers) → build → gitleaks → `pnpm audit --audit-level high`. Add the CI badge to README.
- **Done when:** a push turns the badge green.
- **Notes:** also runs the format check, migrate + seed twice, and a secret grep on the build output. Database and Redis suites fail instead of skipping when `CI=true`. Current action majors (the Node 20 ones no longer run). gitleaks has a small allowlist (`.gitleaks.toml`) for empty env placeholders; the audit needed a pnpm override for Next's bundled PostCSS.
- **Commit:** `ci: run lint, typecheck, tests, gitleaks and audit on every push`

#### [x] 0.8 First production deploy
- **Implements:** ARCHITECTURE §3.2, §18.1, §18.3; PRD §15.
- **Steps:**
  1. `infra/Dockerfile` (multi-stage, non-root, `node:22-slim`).
  2. Provision Postgres and Redis in Singapore or Mumbai on never-sleep plans (≥ 2 GB Postgres storage, DATABASE §10.1).
  3. Create the app service (1 replica for now), set env from the host secret store, release command `pnpm db:migrate && pnpm seed`.
  4. Put the URL in README; add the demo fan login.
- **Done when:** Day 1 gate passes on the public URL.
- **Notes:** live at <https://krikbuzz.up.railway.app> (Railway, Singapore; on the Trial plan's one-time $5 credit, see 6.3). The project is declared in `.railway/railway.ts` (Infrastructure as Code) instead of `railway.json`, which Railway has deprecated, new services can't use, and which stops working on 1 Jan 2027. The release step is one command, `node apps/server/dist/release.js` (roles → migrations → seed), because Railway runs it without a shell; it also creates the app roles, so Postgres needs no public address. CI runs the built release step. `GET /api/health/details` added so the gate has an admin route. Found and fixed on the way: `next.config.ts` needs TypeScript at runtime (now `.mjs`), Railway's default `PORT` 8080 (pinned to 3000), and error logs that included query parameters (emails, a password hash). Pushes to `main` deploy automatically once CI passes (Railway's GitHub app has access to this repo only; the trigger waits for check suites).
- **Commit:** `chore(deploy): add Dockerfile and first production deploy`

---

### P1 — Live core (Day 2, Tue 22 Dec)

**Goal:** an always-live match that every client receives in order, with gap-free reconnect.

#### [x] 1.1 Scoring engine
- **Implements:** PRD M2, §8 rules; ARCHITECTURE §8.1.
- **Steps:** `packages/shared/src/scoring/{state.ts, apply-ball.ts, scorecard.ts}`: pure `applyBall(state, delivery) → { state, ball, events }`; overs display; run rate (2 dp, 0 before first legal ball); required rate; strike rotation; end-of-over swap; new batter at dismissed end; innings end on overs / 10 wickets / target passed mid-over; run out on a wide; events `over_end`, `innings_end`, `game_end`. `predictions/buckets.ts`: `bucketOf`, `pointsFor`.
- **Tests (unit):** wide (+1, not legal, not faced), no-ball with bat runs (faced, not legal), byes/leg byes (legal, extras only), each wicket kind, odd-run strike swap, over rollover, all out mid-over, chase won mid-over, run out on a wide, run rate formatting, buckets for 0, 5, 6, 10, 11, 24.
- **Done when:** 100% branch coverage on `scoring/` and `buckets.ts`.
- **Notes:** `applyBall(state, delivery, bowlerId)` takes the bowler from the simulator, so bowler rotation stays out of the rules engine; it rejects a bowler changing mid-over or bowling consecutive overs. The innings state also carries the batting order and the over in progress, so `over_end` reports the over's runs (extras included, as predictions count them) without re-reading balls. `game_end` carries the winner and margin. `buildScorecard(balls)` gives batting, bowling (maidens, economy), extras and fall of wickets. `pnpm --filter @krikbuzz/shared test` now fails below 100% coverage on `scoring/` and `predictions/`.
- **Commit:** `feat(shared): add pure scoring engine with cricket edge-case tests`

#### [x] 1.2 Roster and outcome model
- **Implements:** PRD §8 outcome table; ARCHITECTURE §8.2.
- **Steps:** `sim/roster.ts` (in-memory players, bowler rotation from 5, never consecutive overs); `sim/outcome-model.ts` (seeded PRNG persisted as `rng_state`; PRD weights; last-over and high-required-rate adjustments; wickets only on legal deliveries).
- **Tests:** same seed → same 500 deliveries; outcome frequencies over 100k draws within ±1% of the weights; no bowler bowls consecutive overs.
- **Notes:** bowler rotation is over n → bowler n mod 5, which also keeps every bowler to the T20 limit of 4 overs. Boosts are ×1.5 (fours, sixes and wickets in the last over; wickets when the required rate is above 12). Simulated run outs fall to either batter, with or without a run completed. Every generated delivery is checked by the scoring engine in the tests.
- **Commit:** `feat(sim): add seeded outcome model and bowler rotation`

#### [x] 1.3 Ball writer transaction
- **Implements:** DATABASE §5.1, §6; ARCHITECTURE §3.3 (fence), §7.1.
- **Steps:** `sim/ball-writer.ts`: one transaction — fenced `UPDATE matches … RETURNING last_seq`, `match_state FOR UPDATE`, `applyBall`, insert ball with `score` jsonb, update snapshot (`last_ball_over`), over scoring (6a), innings void (6b), game rollover (6c). Returns the ball, derived events and scored predictions. `balls/mapper.ts` maps rows to the API §3.4 Ball shape.
- **Tests:** contiguous seqs over a full game; snapshot equals recomputation from balls; stale epoch → rollback and `NotLeader` error; game rollover keeps `seq` running.
- **Done when:** a test bowls 3 full games through the writer with all assertions green.
- **Notes:** the delivery is decided inside the transaction from the locked snapshot (a `decide` callback), and the PRNG state is saved in the same commit, so a crash between deciding and writing can't skip or repeat a delivery. The over in progress is read from that over's balls rather than stored. Innings and game changes are written into `match_state` by the same ball that ends them. Fixed on the way: the database test harness raced when several test files set up roles at once (now serialized with an advisory lock).
- **Commit:** `feat(sim): add fenced single-transaction ball writer`

#### [x] 1.4 Simulator, leader election, watchdog, admin control
- **Implements:** ARCHITECTURE §3.3, §8.2–8.4; API §4.9.
- **Steps:** `jobs/leader.ts` (Redis `SET NX PX`, Lua renew, Postgres epoch, advisory-lock fallback); `sim/simulator.ts` (drift-free `setTimeout` chain from the scheduled time, `BALL_INTERVAL_MS`); `sim/watchdog.ts`; `modules/admin/routes.ts` with `start|pause|resume|step|speed|reset|force`, 60 s auto-resume, forwarding via `sim:control` when not leader.
- **Tests:** `step` produces exactly one ball; pause auto-resumes; fan → 403; interval drift over 200 ticks < 50 ms total; two electors → exactly one leader.
- **Notes:** election runs every 1 s, not 3 s, and a new leader schedules from the previous leader's last ball: with both, four graceful handovers at 2.5 s per ball left at most 2.84 s between balls (with 3 s rounds and a fresh schedule it measured 3.3 s at 1 s per ball, and could reach ~5.5 s at 2.5 s). The delivery for `force` is a bowled wicket or the given runs off the bat. `reset` is its own fenced transaction (`resetGame`). `/api/health/details` now fills `leader`, `match` and this instance's `simulator`. Found and fixed: the control channel's `redis.duplicate()` connection was used before it was ready, so forwarded admin commands would never have been answered.
- **Commit:** `feat(sim): add leader-elected simulator with watchdog and admin controls`

#### [x] 1.5 Bus
- **Implements:** ARCHITECTURE §5.1 `realtime/bus.ts`, §7.1.
- **Steps:** `Bus` interface (`publish(matchId, msg)`, `subscribe(handler)`); `InProcessBus` (EventEmitter) and `RedisBus` (separate subscriber connection, `match:*`). Writer publishes **after commit**.
- **Commit:** `feat(realtime): add bus interface with in-process and Redis implementations`
- **Notes:** `sim/events.ts` turns each committed ball into its API §5.3 messages, in order: the ball (with `ts` stamped at publish), the prediction window its first delivery moves (lock N, open N+1 unless N is the last over), `over_end` with the bucket, `innings_end`, and `game_start` when a game ends; an admin reset also sends `game_start` with the last ball's seq as `atSeq`. `publish` never throws: with Redis down a message is dropped and logged once per outage (the ball is already in Postgres; the hub's gap guard in 1.7 recovers it). Both buses deliver asynchronously, so no handler runs inside the simulator's tick. `/api/health/details` gains `bus: {up, lastSeq}`, the last ball this instance received. Checked with two local instances: the non-leader received every ball through Redis.

#### [x] 1.6 Matches and balls REST
- **Implements:** API §4.3; DATABASE §5.2.
- **Steps:** `GET /api/matches`, `GET /api/matches/:id` (with `predictableOvers`), `GET /api/matches/:id/balls?since&limit` (`nextSince`, `truncatedBefore`), `Cache-Control: public, max-age=1`.
- **Tests:** exact key sets; `since` default 0; `-1` / `abc` → 400; unknown match → 404; contiguous ascending balls; `since` beyond latest → `[]`.
- **Commit:** `feat(api): add matches and ball replay endpoints`
- **Notes:** found that the simulator never wrote `matches.status`, so only the leader knew about a pause: it now records `live`/`paused` on every start and pause, fenced by epoch, and every instance reads it. Batter and bowler figures in the state come from the shared `buildScorecard` over the current innings' balls; `requiredRate` and its helpers in shared now take just the fields they read (`InningsProgress`). Player names come from a directory the matches service caches per match, since modules may not import the simulator's roster. Both new `balls` queries have an `EXPLAIN` test over 50,000 balls (no sequential scan). `ballIntervalMs` reports the configured interval, not a live admin speed change.

#### [x] 1.7 WebSocket hub
- **Implements:** PRD M3; ARCHITECTURE §7.2–7.5; API §5.
- **Steps:** `realtime/upgrade.ts` (validate `matchId`, `since`, `types`, optional `token`; 4400 / 4404; no-Origin allowed; per-IP cap); `connection.ts` state machine (`replaying` with buffer → `live`); paged replay (500, backpressure); buffer flush of `seq > lastSent`; `snapshot` when no `since`; stringify once per message; 1 MB → 4008; `types=ball`; `ping`/`pong`; 25 s heartbeat; gap guard on bus messages; Postgres polling while the bus is down; graceful shutdown with 1001.
- **Done when:** a manual `wscat` session replays from `since=0` and continues live without a gap.
- **Commit:** `feat(ws): add hub with subscribe-then-replay and gap-free flush`
- **Notes:** checked with two local instances at 1 ball/s: `since=0` replayed and continued live on both with no gap; stopping one instance closed its sockets with 1001 and the client reconnected to the other with its `since`, receiving balls 1–101 contiguous. Found and fixed: a `since` ahead of the latest ball let older balls through (the socket now counts `since` as already sent); a `ping` sent right after opening was lost because the hub wasn't listening yet (the upgrade pauses the socket until it is); `types=ball` without `since` received a `snapshot` (it now goes live without one). A disallowed browser `Origin` gets 403 and a full per-IP quota 429 before the handshake. `/api/health/details` gains `sockets.thisInstance`. 20 hub tests on real sockets (including a ball committed mid-replay delivered once, the bus gap fill and Postgres polling while the bus is down) and 4 connection unit tests (4008 at 1 MB backlog or 2,000 buffered messages).

#### [x] 1.8 Realtime test suite
- **Implements:** API §10 WebSocket row; PRD §14.
- **Tests:** strictly increasing seq; `since=N` starts at N+1; disconnect 10 s + reconnect → continuous; **ball committed during replay delivered exactly once** (inject a commit between query and flush); `types=ball` sends only balls; bad params → 4400; unknown match → 4404; slow consumer → 4008.
- **Commit:** `test(ws): cover replay ordering, reconnect race and close codes`
- **Notes:** `test/realtime/replay.test.ts` adds ordering through a 500-ball page boundary, `since` at several points, network loss with ten balls missed and a reconnect, four reconnects while balls arrive every 50 ms, the commit-between-query-and-flush race repeated 20 times (TESTING §6.5) plus the opposite interleaving (ball in both page and buffer, sent once), a real-socket 4008 from a replay buffer over 2,000 messages, and two instances over real Redis (same feed on both; the leader's fan gets 1001 and resumes on the other instance with nothing missed). The disconnect is measured in missed balls, not wall-clock seconds: ten balls is ten seconds at the fastest admin speed, and the server's behaviour depends only on the count. The 1 MB send-backlog 4008 stays a unit test (`connection.test.ts`), since filling kernel buffers on localhost is slow and flaky. Shared setup moved to `test/realtime/harness.ts`. Checked that the tests catch real bugs: disabling the flush's duplicate check fails the both-places test, and dropping live messages during replay fails all 20 race runs. Realtime suite: 61 tests in about 3 s.

#### [x] 1.9 Load script and first live run
- **Implements:** PRD §14 "Measuring latency honestly"; ARCHITECTURE §19.
- **Steps:** `scripts/load-ws.ts`: N clients, clock offset via `ping`/`pong`, per-message `receivedAt − ts − offset`, missed/duplicate detection per client, forced reconnects, p50/p95/p99 report as Markdown.
- **Done when:** Day 2 gate passes; the 50-client table in README Results is filled with the real numbers, machine and region.
- **Commit:** `feat(scripts): add WebSocket load and gap test`
- **Notes:** first live run (22 Dec 2026, 15:32 IST, from an Apple M5 MacBook in India to Railway Singapore): 50 clients × 5 min, 121 balls, 6,050 ball messages (all expected), 249 staggered reconnects with `since=lastSeq`, **0 missed, 0 duplicates, p50 41 ms, p95 140 ms, p99 278 ms, max 618 ms**; no unplanned closes; script CPU 1.7% of one core. p99 is close to the 300 ms bar and was 179 ms four minutes in, so the tail is most likely the network path from the client rather than the server (the same script on localhost measures p99 3 ms); the 500 and 1,000 runs belong on a VM in Singapore (TESTING §9.1). Day 2 gate: match bowling unattended (`lastBallAgeMs` < 1 s, simulator running), `/ws?since=0` streams (checked in 1.7), load run passed. The script uses Node 22's built-in WebSocket client, so it adds no runtime package; `scripts/` is now typechecked (`tsc -p scripts` in `pnpm typecheck`). Clients start at the live edge (`since` = the REST head), a ball still in flight at the end is waited for (5 s) before counting a miss, and every ball gets a latency sample: a connection that closes before its pongs uses the client's previous offset, or the run's median. Tested locally too: 50 clients with an instance restart mid-run (all 50 got 1001, reconnected, 0 missed). Reports go to `reports/` (git-ignored); the numbers live in README Results.

#### [x] 1.10 Minimal live UI
- **Implements:** ARCHITECTURE §7.6, §14.2; DESIGN scoreboard header, delivery chip, feed row.
- **Steps:** `lib/ws-client.ts` (backoff with jitter, `since=lastSeq`, dedupe, REST gap fill, `online` / `visibilitychange`); `stores/match-store.ts`; `ScoreHeader`, `OverStrip`, `DeliveryChip`, `FeedRow`, `ConnectionPill`.
- **Done when:** the live URL shows the match updating on a phone; airplane mode on/off shows "Caught up N balls".
- **Commit:** `feat(web): add live score header, over strip and ball feed`
- **Notes:** a ball carries the score but not batter or bowler figures, and the browser can't rerun `applyBall` (that needs the full innings state: batting order, non-striker, next batter). ARCHITECTURE §14.2 assumed it could. Instead the leader publishes an additive `state` message (API §5.3) after each ball: one database read per ball for the whole audience, not one REST call per fan. Wire types moved to `packages/shared/src/wire.ts`. The feed client (`lib/ws-client.ts`) asks for a snapshot first and resumes with `since=lastSeq` afterwards; replay counts as over once 300 ms pass with no ball, which gives "Caught up N balls"; a socket silent for 30 s is replaced; 4400/4404 stop retrying. Until commentary exists (3.4) feed rows show a muted plain line ("Sen to Rao, four."). Added the `on-outcome` token for text on four, six and wicket chips. Checked locally in the browser at 375 × 812 in both themes: stopping the page's server for ~5 s while another instance kept bowling showed Reconnecting → "Caught up 14 balls" → Live, and the page's last seq matched the server's. Airplane mode on a real phone is the live check. Found on the live site: production's `PUBLIC_ORIGIN` was Railway's generated domain (`${{RAILWAY_PUBLIC_DOMAIN}}`), so browsers on krikbuzz.up.railway.app got a 403 on `/ws` (clients without an Origin, like the load test, were unaffected). `.railway/railway.ts` now spells the domain out and declares `checkSuites: true` (set by hand earlier, so an apply would have dropped it). Applied on 22 Dec; on the live URL at 375 × 812 the page shows Live, a chase header (target, RRR), and batter, strike and bowler figures changing ball by ball. Web unit tests (Vitest, 38): feed client with a fake socket and timers, store, chip and dismissal text. Header collapse, tabs and the announcer come in 4.1 and 4.3.

---

### P2 — Predictions, leaderboard and chat (Day 3, Wed 23 Dec)

#### [x] 2.1 Prediction insert and reads
- **Implements:** PRD M4; DATABASE §5.3; API §4.4.
- **Steps:** service validates innings/over range (400) then runs the `FOR SHARE` insert; maps 0 rows → 409 `OVER_LOCKED`, `23505` → 409 `PREDICTION_EXISTS` (with the existing prediction); `GET /predictions/me` with derived `locked` status; 30/min/user limit.
- **Commit:** `feat(predictions): add race-safe prediction insert and my predictions`
- **Notes:** `modules/predictions` (repo → service → routes); body and query schemas in `packages/shared/src/schemas/predictions.ts`. The over limit comes from the match (400 with `fields.over`); unknown match → 404 before the insert. `locked` is derived from `match_state`: an open row whose over has a delivery, or whose innings or game is already over. DATABASE §5.3's test description assumed `created_at` marks the commit; it marks the transaction start, so the tests check the lock order directly: inserts blocked behind a held `FOR UPDATE` all fail once it commits, a ball waits behind a held `FOR SHARE`, and 3 rounds of 50 inserts racing a real first ball each return 201 or `OVER_LOCKED` with exactly the 201s stored. Removing `FOR SHARE` makes the blocking test fail. EXPLAIN test: `/me` uses `predictions_one_per_over_key` with 50,000 rows loaded.

#### [x] 2.2 Prediction events
- **Implements:** API §5.3 (`prediction_window`, `over_end`, `prediction_result`).
- **Steps:** writer emits `locked` / `open` windows on an over's first delivery, `over_end` with runs and bucket; hub sends `prediction_result` to token-holding sockets of scored users.
- **Commit:** `feat(predictions): broadcast windows, over ends and personal results`
- **Notes:** `prediction_window` and `over_end` already went out from 1.6. New here: the ball writer and admin reset return each settled prediction (scored with bucket, voided with its over), `sim/events.ts` turns them into one bus-only `prediction_results` bundle published after the ball's other messages, and each hub sends every signed-in user only their own `prediction_result` (no user ids on the wire). Wire type `PredictionResultMessage` in `packages/shared/src/wire.ts`; the browser feed holds it until its ball like other events (shown in 2.6). Tests: bundle shape and order, reset voids, writer returns exactly the voided rows, hub delivers to the right user only (not anonymous or `types=ball` sockets).

#### [x] 2.3 Leaderboard
- **Implements:** ARCHITECTURE §9; DATABASE §5.4, §7; API §4.5.
- **Steps:** `lb-apply-over.lua` (idempotent via `applied` marker, `all` and `game:{n}` keys); rebuild on leader start or missing key; `GET /leaderboard?scope` with tie-breaking and optional `me`; Postgres fallback; `leaderboard` broadcast (top 20) after each scored over.
- **Commit:** `feat(leaderboard): add Redis projection with Postgres fallback`
- **Notes:** `redis/leaderboard.ts` (Lua apply with `applied` marker; returns "missing" instead of incrementing an absent board), `modules/leaderboard` (repo with `rank()` window, service, route). Only the leader writes, on one serial chain in `main.ts`: rebuild on election, apply after each scored over (rebuild if missing), then publish `leaderboard` (top 20 of `all`). Readers use Redis candidates (everyone tied with the 20th) plus a Postgres lookup for names and tie-breakers, cached 2 s; no board or Redis down → Postgres directly. Docs said any reader rebuilds a missing key; that could double-count against the leader's increments, so readers only fall back. Found by the test comparing both paths: Postgres compared first-prediction times in microseconds and JS in milliseconds, so near-simultaneous predictions ranked differently; `first_at` is now cut to milliseconds. Tests: projection equals the ledger after 6 real overs (both scopes), both read paths return identical bodies, re-apply is a no-op, deleted boards fall back then rebuild exactly, `me` rules, 400/404, cache headers; ranking unit test. Checked locally: a predicted over produced `prediction_result` then `leaderboard`, and `me` matched.

#### [x] 2.4 Concurrency tests
- **Tests:** 50 concurrent predictions across the first-ball commit → every accepted row committed before the ball, every other rejected, never both; duplicate → 409; scoring for over totals 0, 5, 6, 10, 11, 24; void on all-out mid-over; leaderboard after N overs equals the SQL query; re-applying an over doesn't double points.
- **Commit:** `test(predictions): cover lock race, duplicates, scoring and voids`
- **Notes:** `apps/server/test/concurrency/predictions.test.ts` (36 tests, ~1.7 s): 20 rounds of 50 inserts on 50 warmed connections racing the over's first ball; the lock order both ways; 5 rounds of 20 parallel duplicates (one 201, nineteen `PREDICTION_EXISTS` pointing at it, one row); scripted overs of 0, 5, 6 (with a wide), 10, 11 and 24 runs scored 10/3/0 in the database and in the writer's result; ten straight wickets: the completed over scored, the all-out over and a later one void, over 0 of innings 2 still open; the same over projected 10 times at once counts once. "Committed before the ball" can't be read from `created_at` (transaction start), so the lock order is tested directly (TESTING §6.5). The first race version wasn't racing (all inserts won, every round): the ball runs a few statements before taking the lock. The second half of the inserts is now spread over those milliseconds and the suite fails if no round lands on both sides (typically 25–34 of 50 accepted). The race tests moved here from the contract file. Leaderboard-equals-SQL stays in `test/contract/leaderboard.test.ts`.

#### [x] 2.5 Chat pipeline (without the LLM)
- **Implements:** PRD M5 gates 1–3, 5; API §4.6; DATABASE §4.6, §5.5.
- **Steps:** validation and sanitising; Lua sliding-window limiter (5 / 10 s, blocked attempts count); `moderation/local-filter.ts` with normalisation (NFKC, leetspeak, repeats, separators), English/Hindi/Bengali word lists, links and phone numbers, cricket allow-list; persist with `author_name`; broadcast `chat`; `GET /chat?before&limit` keyset paging. The LLM step is a no-op until 3.5.
- **Tests:** 7 messages in 1 s → 5 × 201 + 2 × 429 with `Retry-After`; local-filter fixtures; "filthy cover drive" passes; HTML in text returned as plain text.
- **Commit:** `feat(chat): add rate-limited chat with local moderation and paging`
- **Notes:** `modules/chat/{repo,service,routes}.ts` and `moderation/{local-filter,word-lists}.ts`; shared `ChatBody` (sanitise, 1–280 code points), `ChatPageQuery`, `ChatMessage`, wire `chat` / `chat_removed`. The limiter is the existing Redis Lua script with `countBlocked`. Pipeline: auth → validate → limit → local filter → (moderator hook, empty until 3.5) → insert → publish on the bus → 201; blocked rows are stored with category and source and return 422. Tests: 66 filter fixtures (English, Hinglish, Banglish, both scripts, disguises, links, phones, email, betting; 27 cricket lines that must pass, including "filthy cover drive", "chakka", "ball"), and a contract suite on real Postgres with two app instances sharing the Redis limiter: 7 in under a second → 5 × 201 + 2 × 429 with `Retry-After`; blocked messages count; 422 categories stored and never listed; HTML returned verbatim; sanitising and code-point length; 401/404; paging walks every visible message newest first. Hub test: chat reaches match sockets but not `types=ball`. Query plan: the chat page is an ordered index walk with no sort; with one match Postgres uses the primary key backwards rather than the partial index (same cost), now noted in DATABASE §5.5. Checked locally with two instances: a message posted on one reached a socket on the other.
- **Day 3 gate (22 Dec 2026, 17:05 IST, live site, from India):** two test fans (`Gate Check 1`, `Gate Check 2`, example.com emails; they stay on the live leaderboard and in chat until account deletion exists in 5.7). Prediction for over 4 of innings 1 while it was being bowled (3.1) → 409 `OVER_LOCKED`; next over → 201, again → 409 `PREDICTION_EXISTS` pointing at the first; that over went 7 runs → own `prediction_result` over the WebSocket (scored, 10), `leaderboard` broadcast with both fans (10 and 3), `GET /leaderboard?scope=game` ranks them 1 and 2 with `me` correct; 7 chats sent back to back (1,008 ms, network round trips included) → 201 ×5, 429 ×2 with `Retry-After: 10`; an abusive message → 422 `abuse`. Passed.

---

### P3 — AI on Claude (Day 4, Thu 24 Dec)

#### [x] 3.1 Claude gateway
- **Implements:** AGENTS §3, §4, §11.
- **Steps:** add `@anthropic-ai/sdk`; `ai/llm.ts` with kill switch, Redis budgets per agent, shared circuit breaker, per-agent model/effort/timeout/retries, `fallbacks: "default"` with the beta header, `cache_control` on system prompts, structured outputs via `client.beta.messages.parse()` + `zodOutputFormat`, `stop_reason` classification, typed error handling, `llm_call` log line. A fake client that replays recorded responses for tests. Lint rule: only `ai/llm.ts` imports the SDK.
- **Tests:** each failure reason (`disabled`, `budget`, `breaker_open`, `timeout`, `refusal`, `max_tokens`, `invalid_output`, `api_error`) maps correctly; breaker opens after 5 failures and half-opens after 30 s.
- **Commit:** `feat(ai): add Claude gateway with budgets, breaker and refusal fallbacks`
- **Notes:** `@anthropic-ai/sdk` 1.23.0. `ai/llm.ts` (settings per agent, request, classification, `llm_call` log, `status()`), `ai/budget.ts`, `ai/breaker.ts`; built in `main.ts` (on when `AI_ENABLED` and a credential exist; nothing calls it until 3.4) and shown under `llm` on `/api/health/details`. Structured outputs use `betaZodOutputFormat` on `create()` with our own validation after the stop reason, not `parse()`, which throws on a refusal or cut-off before `stop_reason` can be read (AGENTS §3 updated). Only thrown errors count toward the breaker; refusals and bad JSON don't. Fallbacks are sent only for models that support them (a Haiku model gets none). Tests: request policy for all six agents (settings, cache_control, fallbacks, nothing forbidden), each failure reason, signal deadline, budgets (shared groups, IST midnight), the breaker's open → half-open probe → re-open / close cycle on a fake clock, the same in Redis across two instances (one probe wins), Redis-down fallbacks, and an SDK contract test. No live call yet: the first real requests come with the evals in 3.8.

#### [x] 3.2 Verifier and templates
- **Implements:** AGENTS §6; PRD §11a template variants.
- **Steps:** `ai/verifier.ts`; `templates/{commentary,answers,summary,refusal}.ts` (40+ commentary variants by event).
- **Tests:** verifier accepts `9.5` for `9.50` and parts of `141/4`; rejects an invented number, an unknown name, an ordinal without support; every template renders for every event type.
- **Commit:** `feat(ai): add grounding verifier and template fallbacks`
- **Notes:** `ai/facts.ts` defines what each agent is given (one ball, one result shape per Ask tool, the innings facts pack) and the commentary event key. `ai/verifier.ts` checks numerals (with `/` scores and decimals split), ordinals, percentages and number words (one to twenty, the tens, century, double, hat-trick…), and capitalised words against the facts; a number word in the facts counts as its value. Templates: 49 commentary variants over 17 events, picked by the ball's seq so a replay shows the same line; a neutral `runs` event covers 5 or 7 off the bat, which only an admin-forced ball can produce; one answer sentence per tool, starting "As of N overs"; a summary with exactly three distinct highlights; fixed refusals. Tests run every commentary variant, every tool's answer and both summary shapes through the verifier.

#### [x] 3.3 Prompt files and schemas
- **Steps:** `ai/prompts/{commentator,moderator,ask-planner,ask-answerer,summarizer}.v1.md` copied from AGENTS §5 with headers; `packages/shared/src/schemas/ai.ts` (`ModerationResult`, `AskAnswer`, `InningsSummary`).
- **Commit:** `feat(ai): add versioned v1 prompts and output schemas`
- **Notes:** The five v1 files were generated from the AGENTS §5 text blocks, and a test keeps them identical. `ai/prompts.ts` checks each header against its file name, picks the newest version per agent (v10 beats v2), and is called in `main.ts`, so a bad prompt fails the boot; the versions are logged with "claude gateway ready". The build copies the prompts to `dist/ai/prompts`. `packages/shared/src/schemas/ai.ts` has `ModerationResult`, `AskAnswer` and `InningsSummary`; gateway tests send each one as a structured-output format and show that a summary with two highlights is `invalid_output` (the SDK can't put "exactly 3" in the API schema, so our own validation catches it).

#### [x] 3.4 Commentator
- **Implements:** PRD M6a; AGENTS §5.1.
- **Steps:** leader-only `p-queue` (concurrency 4), connected-fan gate, call → verify → template fallback, `UPDATE … WHERE commentary IS NULL`, `commentary` broadcast.
- **Tests:** with the fake client hanging for 10 s, ball fan-out latency is unchanged (this is the M6a proof); invented number → template; budget spent → template.
- **Commit:** `feat(ai): add off-path commentary with verification`
- **Notes:** `ai/agents/commentator.ts` (p-queue, concurrency 4; past 16 waiting, templates are written outside the queue), `ai/repo.ts` (`UPDATE … WHERE commentary IS NULL … RETURNING`), `redis/presence.ts` (socket counts per instance in `ws:sockets`, summed by the leader). `CommentaryMessage` added to the shared wire types and the bus. The web feed orders it by its ball's `seq` and the store fills that row's commentary once; the skeleton-and-crossfade row comes with the match UI in 4.1. Tests: grounded line → `llm`; invented number, invented name, > 20 words, two lines → template; budget spent, AI off, no fans → template with no request; refusal and API error → template; first writer wins; the concurrency cap and the backlog bypass; the M6a proof (200 balls through the bus with Claude hanging: all arrive, `inFlight` stays 4, p99 within 5 ms of AI-off); a database test writes back through the app role and a replay carries the line. Locally with two instances, a socket on the follower got every ball's commentary 1–3 ms after the ball, and the leader's skip reason switched from `no_fans` to `disabled` once that socket connected.

#### [x] 3.5 Moderator and re-checker
- **Implements:** PRD M5 gate 4; AGENTS §5.2–5.3.
- **Steps:** plug the moderator into the chat pipeline after the local filter (1.5 s); timeout → publish with `llm_async` and enqueue the re-checker; re-check block → `removed` + `chat_removed`.
- **Tests:** abusive fixture → 422 with category; injection fixture blocked or classified without obeying; timeout path publishes then removes.
- **Commit:** `feat(chat): add Claude moderation with async re-check`
- **Notes:** `ai/agents/moderator.ts` (the `Moderator` interface now lives here; chat imports it) and `modules/chat/recheck.ts` (p-queue, 2 at once, 1,000 max). `ChatRepo.remove` flips `visible` → `removed` only. Contract tests on a real database with a scripted Claude: allowed → 201 `llm`; abuse the local filter misses → 422 with Claude's category, stored `blocked`, never published; an injection attempt reaches Claude only inside one pair of data tags (its block is a 422); a link never reaches Claude; timeout → 201 `llm_async`, then the re-check removes it, broadcasts `chat_removed` and the page no longer lists it; timeout then allow → stays visible; AI off → `local`, no call. Whether Claude itself resists the injection fixtures is measured by `eval-moderation` with live calls (task 3.8).

#### [x] 3.6 Ask the match
- **Implements:** PRD M6b; AGENTS §5.4; DATABASE §5.7; API §4.7.
- **Steps:** `ask/tools.ts` (13 strict tools on the `ai` pool, `asOfSeq` snapshot, roster name matching); `planner.ts` (manual loop, ≤ 3 rounds, parallel tool execution, shared 4 s deadline, `cannot_answer`); `answerer.ts`; verifier → template; 10 s answer cache; 10/min/user limit.
- **Commit:** `feat(ai): add Ask the match with SQL tools and grounded answers`
- **Done 22 Dec:** the tools compute from one snapshot read through the read-only role, using the shared scorecard code, and are checked against the SQL in DATABASE §5.7 on a bowled game. Planner, answerer, verifier fallback, cache, refusal, 503 and the 10/min limit have contract tests with a scripted Claude. Real-model accuracy is measured by `eval-ask` (task 3.8).

#### [x] 3.7 Innings summary
- **Implements:** PRD G2; AGENTS §5.5; API §4.8.
- **Steps:** facts pack SQL; summarizer → verify → template; idempotent insert; `innings_summary` broadcast; `GET /summary` with `SUMMARY_NOT_READY`.
- **Commit:** `feat(ai): add innings summary with three highlights`
- **Done 22 Dec:** facts pack from the shared scorecard code, checked against SQL over 5 bowled games; every innings' fallback card is schema-valid and passes the verifier; one row per innings however often the job runs; a new leader fills in missing cards. Locally the leader wrote cards for three finished innings at startup and `GET /summary` returned the latest. Real-model quality is measured by `eval-summary` (task 3.8).

#### [ ] 3.8 AI evals
- **Implements:** AGENTS §9; PRD §11b eval table.
- **Steps:** `pnpm seed:game` deterministic game; fixtures (20 Ask questions, 60 moderation lines, 200 commentary balls, 5 games of summaries); `scripts/eval-ai.ts` writing `reports/ai-eval.md`; recorded-response mode for PR CI; nightly live run.
- **Done when:** Day 4 gate passes; README AI eval table filled from the live run. **The live run spends API credit: confirm before running.**
- **Commit:** `test(ai): add grounding, moderation, commentary and summary evals`
- **Progress 22 Dec:** suites, fixtures, seed games (in memory, seed 42), offline / replay / live modes and the report are built and tested at no cost. Still open: the paid live run, its recordings and the PR CI replay step. **Not run: no API budget** (decided 22 Dec); production stays on templates, and the README table shows the offline result.

---

### P4 — Product UI, accessibility and scale-out (Day 5, Fri 25 Dec)

#### [x] 4.1 Full match centre UI
- **Implements:** PRD M7, §12; DESIGN components.
- **Steps:** header collapse on scroll; tabs with arrow keys; Live (feed, over-end rows, summary cards, commentary fade-in); Scorecard (both innings via `scorecard.ts`); Predict (countdown bar, three buttons, selected/locked states, result toast); Leaderboard (pinned "you" row, scope toggle); Chat (composer, counter, inline 429 countdown and 422 message); Ask (suggestion pills, answer with "As of" tag); login, signup, admin pages; match list.
- **Done when:** every panel matches the DESIGN.md spec at 390 px in both themes.
- **Commit:** one per tab, e.g. `feat(web): add predict tab with lock countdown and results`
- **Done 22 Dec:** all five tabs, the collapsing header, sign-in, sign-up, admin controls and the match list, checked in the browser at 390 × 844 (night) and 1280 × 800 (day, chat in the right rail) against a local server: a prediction scored and its toast showed on another tab, 422 and 429 lines in chat, Ask answered and fell back with AI off. Committed in four pieces rather than one per tab, because the match centre imports every panel. Accessibility (axe) and the remaining states are 4.2–4.4.

#### [x] 4.2 Loading, empty and error states
- **Implements:** PRD §12 states table; DESIGN states table.
- **Done when:** each of the 18 state cells can be forced in a Storybook-free dev toggle (`?state=empty` etc.) and renders the specified copy.
- **Commit:** `feat(web): add loading, empty and error states for every panel`
- **Done 22 Dec:** `?state=loading|empty|error` on the match page (`apps/web/lib/forced-state.ts`) forces every panel at once; all 18 cells checked in the browser at 390 × 844 against the DESIGN.md copy. Added the feed's Retry button and moved Predict's server message into the countdown's place. The switch changes only what that browser shows, so it also works on the live site.

#### [x] 4.3 Accessibility and motion
- **Implements:** DESIGN Accessibility and Motion; ARCHITECTURE §14.3.
- **Steps:** `lib/announcer.ts` (wickets, boundaries, over ends; "announce every ball" setting); landmarks; focus rings; `aria-describedby` errors; reduced-motion handling; `forced-colors` checks.
- **Tests:** Playwright + axe on every route at 390 × 844 → 0 violations.
- **Commit:** `feat(web): add live announcements and accessibility pass`
- **Done 22 Dec:** `lib/announcer.ts` with an "Announce every ball" switch in a new header settings menu; wicket moment (header tint, "Wicket" line, 60 ms vibration unless reduced motion) and a boundary sweep; forced-colours edges on chips and selected controls. 32 Playwright specs (`apps/web/e2e/`: axe on every route including the match list's three states, every match tab signed in and out, all 18 panel states, keyboard tabs and focus ring, the settings switch, reduced motion) pass in both themes at 390 × 844 and now run in CI against the built app. axe found and I fixed: an `aria-label` on plain elements (two loading placeholders and the match list's, which only the slower live site showed), faint chat times and removed-message text, faint disabled button text, and a red-on-red "Wicket" label. Playwright is pinned to 1.61.0 so it uses the Chromium build already installed here. Score-digit rolling and the leaderboard row slide from DESIGN Motion are not built yet.

#### [x] 4.4 Performance
- **Steps:** Lighthouse CI config; fix until mobile Performance ≥ 90 and Accessibility 100.
- **Commit:** `perf(web): meet Lighthouse mobile targets`
- **Done 22 Dec:** `lighthouserc.cjs` + `pnpm lighthouse` (mobile, 3 runs, median; Performance ≥ 90, Accessibility 100, LCP ≤ 2.5 s on `/match/demo`, `/` and `/login`), and `nightly.yml` running it and the browser specs against the live site. Fixes: zod left the browser bundle (the shared package now builds one file per module and `chatLength` moved to a zod-free `text.ts`; match page first load 157 → 128 kB), the header's loading placeholder matches the loaded header's height, the font is no longer preloaded, and the home page renders the match list on the server. Local build: match page Performance 94–99, LCP 2.26 s; home 100, LCP 0.6 s; sign-in 100.

#### [x] 4.5 Two instances
- **Implements:** PRD G1; ARCHITECTURE §3.3, §7.3, §18.3.
- **Steps:** switch prod to `RedisBus`; `infra/nginx.conf` and `docker compose up` with 2 instances; host replicas → 2; tests: client per instance gets identical seqs; kill the leader → takeover ≤ 10 s, no gaps; Redis stopped → match continues via advisory lock and polling.
- **Done when:** Day 5 gate passes.
- **Commit:** `feat(realtime): run two instances over Redis pub/sub with failover`
- **Done 22 Dec:** production already used `RedisBus` whenever `REDIS_URL` is set, so no code switch was needed. `scripts/failover.ts` (`pnpm test:failover`, also a CI step) starts two built instances and runs the Day 5 checks. The instances reach Redis through a TCP proxy the script owns, so "Redis down" never touches the real Redis. The leader lock went from 10 s to 8 s: with 10 s the next ball after a crash came at 11.0 s; it now comes at 8.9–9.0 s. `docker-compose.yml` gained the `prod-like` profile (release step, `app1`, `app2`, `nginx` on :8080) and `infra/nginx.conf`; neither Docker nor nginx runs on the dev Mac, so a CI job (`compose`) builds the image, checks health, a page and live balls through nginx, then stops each instance in turn.
- **Day 5 gate (local, 22 Dec, two runs):** both instances delivered the same 6 balls; leader killed with SIGKILL → the other bowled the next ball after 9.0 s and 8.9 s, no gap, and a client of the dead instance resumed with `since`; SIGTERM handover 1.0 s; Redis cut → Postgres advisory lock, both instances delivered 13–15 balls by polling, longest pause 1.6 s; Redis back → lock on Redis, feed continuous. axe 0 (task 4.3). **Not yet on the live site:** Railway still runs 1 replica, because a second one costs more compute; `.railway/railway.ts` stays at 1 until the owner approves.

---

### P5 — Bonus and hardening (Day 6, Sat 26 Dec)

#### [x] 5.1 PWA offline scorecard
- **Steps:** Serwist service worker; precache shell and `/offline`; `lib/offline-store.ts` saves snapshot and scorecard to IndexedDB at each over end; "Offline, as of …" label.
- **Commit:** `feat(web): add PWA with offline scorecard`
- **Done (23 Dec):** Serwist 9.6 worker (`app/sw.ts`, built to `public/sw.js`, off in `next dev`) precaches the app and `/offline` and caches pages as they are visited; web manifest and icons. The device keeps one record per match (live state plus this game's balls, not a pre-built card, so the shared scorer rebuilds it), written once the game's balls load and at every over and innings end. Opened offline, the header, feed and Scorecard show the saved match marked "Offline · 17.2 ov" / "Offline, as of 17.2 ov"; a page never visited shows `/offline` with the same card. The game history request now waits for the Scorecard tab or 5 s after load, which keeps the match page's Lighthouse LCP at 2.26 s (it rose to 3.3 s when it ran at load). Playwright `offline-pwa` (manifest, offline reload, unvisited page, back online), 36 browser specs pass.

#### [x] 5.2 Wicket push
- **Implements:** API §4.10; ARCHITECTURE §14.4.
- **Steps:** VAPID keys in secrets; `GET /push/public-key`, `POST` / `DELETE /push/subscribe`; leader `jobs/wicket-push.ts` (template text, 5 s timeout, delete on 404/410); toggle in the header menu.
- **Commit:** `feat(push): notify subscribers on every wicket`
- **Done (23 Dec):** `modules/push` (routes, service, repo; 404 `PUSH_DISABLED` on every route without keys; an endpoint registered again is re-bound to the latest fan with 200); `jobs/wicket-push.ts` on the leader after the ball is published: one template push per subscription ("Arjun Rao c Mehta b Sen · 141/4 (16.3 ov)"), 20 at once, 60 s TTL, 5 s timeout, 404/410 delete the row, other failures set `last_error_at`, never throws into the simulator; the service worker shows it and a tap opens the match. "Notify me of wickets" in the header menu, with notes for signed out, blocked, unsupported, iPhone (add to Home Screen first) and push not configured. The scorebook dismissal wording moved to `packages/shared` so the scorecard, feed and push agree. Tests: 14 (routes on a real database, job with a fake push service) and Playwright `push` (switch states; on/off against the API with the browser's push registration faked, since Playwright's Chromium can't register with a real push service). Checked locally: a real wicket sent to a dead endpoint and recorded the failure. **Live (23 Dec):** VAPID keys set on Railway (private key only in Railway's variables); `/api/push/public-key` answers on the live site. Real delivery to a phone is the owner's check.

#### [x] 5.3 Voice Ask
- **Steps:** `lib/voice.ts` (`SpeechRecognition` `en-IN`, `speechSynthesis`); mic button only where supported.
- **Commit:** `feat(web): add voice input and spoken answers to Ask`
- **Done (23 Dec):** `lib/voice.ts` (the browser is passed in, so it is unit-tested with fakes): one `en-IN` question per tap, the mic doubles as Stop, fan-facing messages for blocked mic, no speech, no microphone and no connection; answers to spoken questions (and "Couldn't answer right now") are read aloud in `en-IN`, and starting to listen stops any answer still being read. The transcript fills the box and is asked at once. Tests: 9 unit, Playwright `voice` (no mic without the API; a spoken question is asked against the real API and its answer read aloud, with the speech APIs faked). Not checked on a real phone: that is the README demo step on Chrome for Android and Safari on iPhone.

#### [x] 5.4 End-to-end tests
- **Tests:** Playwright at 390 × 844: signup → predict → chat → ask; offline scorecard; admin force wicket.
- **Commit:** `test(e2e): cover the fan journey, offline mode and admin controls`
- **Done (23 Dec):** every spec in TESTING §6.8 now exists: `fan-journey`, `reconnect`, `prediction-lock`, `chat-limits`, `auth` and `admin` join `offline-pwa`, `a11y`, `reduced-motion`, `push` and `voice` (62 runs, both themes). Feed rows carry `data-seq`. `reconnect` drops the socket through Playwright's WebSocket routing (Chromium's offline mode leaves an open socket alone) and checks the caught-up feed has no gap. Prediction specs wait for an over with 3+ balls left, and accept a void if the innings ends first. The admin spec signs in with `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD`, an `ADMIN_EMAILS` address, once per worker; CI sets both plus `SIGNUP_RATE_LIMIT=1000` for its throwaway server. Specs that create accounts or control the match run only against local servers. Full suite passed 4 runs in a row locally.

#### [x] 5.5 Load at scale
- **Steps:** run `load-ws.ts` with 500 and 1,000 clients for 5 minutes against production; profile and fix (stringify once, backpressure, socket caps) until targets hold.
- **Done when:** README Results has all three rows from real runs.
- **Commit:** `perf(ws): hold p99 under 1 s at 1,000 clients`
- **Done (23 Dec):** both bars held on the live site (Railway Singapore, 1 instance) with no server change, so the commit is `test(load): …` rather than `perf(ws): …`. Run from the Apple M5 MacBook in India rather than a Singapore VM (no budget for one), so latency includes the home-to-Singapore network path. 500 × 5 min: p50 62 ms, p95 131 ms, p99 231 ms, max 1,432 ms, 62,500/62,500 ball messages, 2,585 reconnects with `since`, 0 missed, 0 duplicates. 1,000 × 5 min: p50 96 ms, p95 397 ms, p99 628 ms, max 1,747 ms, 128,000/128,000, 5,285 reconnects, 0 missed, 0 duplicates, no unplanned closes; script CPU 23% of one core. A first 500 run reported 1 missed: one connection dropped (1006) near the end and was still in its reconnect back-off when the script's 5 s catch-up wait ran out. The script now waits 15 s, reports mid-stream gaps and clients still reconnecting at the end separately, stops counting balls bowled after the run (the "expected" total now matches exactly), and accepts the `--` that `pnpm load:ws --` passes. 1,000 clients against a local server: p99 19 ms.

#### [x] 5.6 Security and operations pass
- **Implements:** ARCHITECTURE §13, §16; API §8.
- **Steps:** CSP and headers verified; CI check that the Next bundle contains no `ANTHROPIC_API_KEY` or `JWT_SECRET` value; `pnpm audit` clean; `GET /api/health/details` (admin or `X-Health-Token`); `GET /api/openapi.json` generated from zod schemas; retention job behind a flag; restore drill (DATABASE §9.4).
- **Commit:** `chore(security): harden headers, add health details and OpenAPI`
- **Done (23 Dec):**
  - **Headers:** pages had none (Next serves them, outside helmet). `middleware.ts` now sends a per-request nonce CSP plus HSTS, nosniff, referrer policy, `X-Frame-Options` and a mic-only `Permissions-Policy`; the root layout renders per request so Next stamps the nonce. The API's referrer policy now matches the spec. `e2e/security-headers.spec.ts` fails on any CSP violation; Lighthouse unchanged (match page 98, LCP 2.26 s).
  - **Bundle and audit:** the CI secret check (JWT_SECRET value and Anthropic key pattern in `.next` and `dist`) and the audit step already existed. `pnpm audit` now reports no advisories at any level: overrides lift semver under `@serwist/next` and esbuild under drizzle-kit's loader, both build-time only.
  - **Health details:** already built (admin or `X-Health-Token`), unchanged.
  - **OpenAPI:** `GET /api/openapi.json`, OpenAPI 3.1 built from the shared zod schemas (`modules/openapi/document.ts`). `test/contract/openapi.test.ts` walks its route table: every route mounted, error bodies in the envelope, user and admin routes 401 without a token, admin routes 403 for a fan, every POST 415/413/400 for text/plain, 11 KB and broken JSON, `/health` byte-equal.
  - **Retention:** `src/db/retention.ts` behind `RETENTION_ENABLED` (off), hourly on the leader, batched; migration 0003 grants `DELETE` on chat and summaries. Tested on a real database. Left off in production: the plan's storage fits.
  - **Restore drill:** `pnpm restore:drill` plus `scripts/ledger-check.sql`. Local drill passed (dump 0.8 MB, restore 0.2 s, ledger clean, instance healthy in 1 s and bowling seq 20793 → 20796, clean again); the check caught a deleted ball and a tampered score on a scratch copy. Not run against the production database (owner's decision, 23 Dec): the Railway Postgres has no public address, and SSH (port 22) to Railway is blocked from the build machine, so `pg_dump` couldn't reach it; the alternative, a temporary public TCP proxy, wasn't worth exposing the database for. The drill also takes `--dump FILE` for a backup taken inside the host.

---

#### [x] 5.7 Account management
- **Implements:** AUTHENTICATION.md §8; API §4.2 and §4.11 (1.1).
- **Steps:** `token_version` check in `requireAuth`; `PATCH`/`DELETE /auth/me`, `/auth/password`, `/auth/logout-all`; `GET`/`DELETE /admin/users`; per-account login limit; `/account` page and admin user list.
- **Tests:** AUTHENTICATION §15.2 management rows.
- **Commit:** `feat(auth): add account self-service and admin user moderation`
- **Done (24 Dec):**
  - The `token_version` check in `requireAuth` and the per-account login limit already existed (task 1.4); this task added the six routes, `/account` and the admin user list.
  - Deletion: chat messages become "Deleted fan" and the user row goes in one transaction (predictions and push rows cascade), then the user leaves the Redis boards.
  - Found on the way: `requireJsonBody` refused a bodiless POST (`Content-Length: 0`, which browsers send for logout-all) with 415. An empty request now passes; a test covers it.
  - Kept zod out of the account page (31.4 → 3.37 kB) by using the zod-free `TEXT_LIMITS`.
  - Tests: `test/contract/account.test.ts` (20: every §15.2 management row, the sensitive limit, admin paging and search, no secrets in logs), `e2e/account.spec.ts` (3) and one more admin spec. Unit 1,002, browser 74 (3 full runs clean).
  - Not done here: deleting the "Gate Check" test accounts on the live site needed an admin login; done in 5.8.

#### [x] 5.8 UI polish pass
- **When:** after 5.7, before the 6.1 code freeze (owner's call, 22 Dec: polish in one pass, not piecemeal).
- **Found on the live site (22 Dec, 375 px):**
  - The wicket wash and "Wicket" line stay on past 1.2 s: in `apps/web/lib/use-moment.ts` the effect re-runs when a ball's commentary arrives (same seq, new object), and its cleanup cancels the timer that clears the moment.
  - Tab labels are cramped at 375 px ("SCORECARD" and "PREDICT" nearly touch).
  - The Day 3 gate accounts ("Gate Check 1", "Gate Check 2") are on the live leaderboard; delete them once 5.7 adds account deletion.
  - Ask and the lower part of Predict are mostly empty when signed out. *Done 24 Dec: Predict shows the three ranges disabled with the points rule; Ask shows what it answers from and four example questions; both offer Sign in and Create an account.*
  - Plus anything the owner flags about colours, layout or spacing, and the motion items left from 4.3 (score-digit roll, leaderboard row slide).
- **Owner's direction (22 Dec):** an extremely smooth, attractive UI and UX: colourful, not plain black.
  - **Colour:** a brighter, more colourful palette in place of the near-black night theme. Before changing anything, show 2–3 colour directions as live previews on the match page and let the owner pick.
  - **Big moments:** a large "W" in wicket red that pops up from the background on a wicket, and the same for a 4 and a 6 in their colours. Short (≤ 1.5 s), never blocking the score, and a still version under reduced motion. *Done 24 Dec: a 64px W / 4 / 6 tile beside the batters for 1.2 s, still under reduced motion.*
  - **Smoothness:** score digits roll, the leaderboard rows slide, tab changes and new feed rows animate, chips pop in, and buttons press; at 60 fps on a mid-range phone, using transform and opacity only. *Done 24 Dec: score roll, leaderboard slide with rolling rank and points, tab fade, presses on tabs and send buttons; feed rows, chips and boundary pops were already in.*
  - **Anything else that lifts the look**, proposed and shown before it lands.
  - **DESIGN.md changes in the same commit:** its Colors section (dark, near-black canvas), its Motion section, and the don'ts that rule out gradients and celebratory effects get rewritten to match what the owner picks. Accessibility stays: text contrast AA, axe 0, reduced motion honoured, Lighthouse still passing.
- **Done when:** each item fixed or consciously dropped, axe still 0, Lighthouse still passing.
- **Lighthouse (24 Dec, live site, mobile, median of 3):** match page Performance 99, LCP 2.17 s; landing 100, LCP 0.83 s; sign-in 100; Accessibility and Best practices 100 on all three. The three Gate test accounts were deleted from the live site by the owner on 24 Dec; the live leaderboard is empty.
- **Sign-in security (24 Dec, owner's request, in place of a hosted auth service):** optional Sign in with Google (OAuth code flow + PKCE, our own tokens, no automatic linking by email), two-step sign-in with an authenticator app and 8 recovery codes, a breached-password warning (Pwned Passwords k-anonymity), and a strength bar, Show/Hide and Caps Lock note. AUTHENTICATION §4.4, §18, §19; API 1.2; migration 0004. Google needs the owner's OAuth client in Railway to switch on.
- **Commit:** `fix(web): polish the match centre`

---

### P6 — Freeze and submit (Day 7, Sun 27 Dec)

#### [ ] 6.1 Code freeze at 4 PM IST
Only documentation and bug-fix commits after this point.

#### [x] 6.2 Documentation complete
- README: live link, demo login, every Progress row, Results tables, screenshots or a GIF, Known limits, Changelog.
- ARCHITECTURE: diagrams match what shipped; trade-offs section reviewed.
- Every doc cross-checked against the code (routes, env vars, tables).
- **Done 25 Dec:** README AI usage log added; ARCHITECTURE, API, DATABASE and DESIGN updated for the fan forecast, results and past-game scorecards.

#### [ ] 6.3 Operations ready
- Uptime monitor on `/api/health` and `/api/health/details` every 5 min with email alerts.
- Spending limits on the host and the Anthropic Console; confirm plans cover 6 weeks.
- Demo fan account works from a private window.
- **Done 24 Dec:** UptimeRobot (owner's free account) checks `/api/health` and `/match/demo` every 5 min, email alerts on. The match page stands in for `/api/health/details`, which needs the `X-Health-Token` secret; that token stays out of a third-party service. Demo fan login checked on the live site. Hosting stays on Railway's Trial plan by the owner's choice (no paid upgrade): a one-time $5 credit, and deployments stop when it runs out. On 24 Dec, $4.71 was left after $0.29 over 22–24 Dec (load tests included), about 10¢ a day, which lasts to roughly early February: a thin margin over 31 Jan. So: no more live load tests or extra replicas, and check the remaining credit (Railway → Usage) each week.

#### [ ] 6.4 Submit by 8 PM IST
Run the §11 checklist, then submit the repo, the live link and the 3-line description (PRD §18).

#### [ ] 6.5 Walkthrough preparation
Rehearse the three 60-second answers (PRD §18) with the file to open for each:
reconnect replay → `realtime/hub.ts` + realtime tests + load report; invented stats →
`ai/verifier.ts` + `agents/ask/` + eval report; 100k fans → ARCHITECTURE §21. Also: why `ws`,
why one origin, the prediction lock SQL (DATABASE §5.3), what happens when Claude is down.

---

### P7 — Operate until 31 Jan 2027

| Cadence | Task |
|---|---|
| Daily (2 min) | Check uptime alerts, `/api/health/details` (last ball age, leader, breaker, AI budget), Anthropic and host spend |
| Weekly | Review error logs and `pg_stat_statements`; confirm database size vs plan (DATABASE §10.1); check the Railway trial credit left (Railway → Usage): at ~10¢ a day it must stay above the days left to 31 Jan × 10¢ |
| On alert | Follow the README/ARCHITECTURE runbook: stuck leader → delete lock key; AI failing → `AI_ENABLED=false`; DB near full → enable retention |
| Before any deploy | CI green, `docker compose up` smoke test, deploy outside 7–11 PM IST when fans are most likely watching |

---

## 6. Cut lines (if behind schedule)

Drop from the bottom first. Never drop anything above the line.

| Order | Feature | Saves | Cost of dropping |
|---|---|---|---|
| 0 | Account management (5.7) | 3 h | Self-service and moderation extras (not graded) |
| 1 | Voice Ask (5.3) | 1 h | ⅓ of the bonus |
| 2 | Wicket push (5.2) | 2 h | ⅓ of the bonus |
| 3 | PWA offline (5.1) | 2 h | ⅓ of the bonus |
| 4 | Lighthouse tuning beyond 80 (4.4) | 2 h | Engineering polish |
| 5 | Innings summary (3.7) | 2 h | G2 |
| 6 | Async moderation re-check (part of 3.5) | 1 h | Moderation quality on timeouts |
| — | **Line: never cut below** | | |
| | Auth contract, scoring engine, ball writer, WS replay, load test, prediction lock, chat 429/422, AI verifier, health endpoint | | These carry most of the points |

---

## 7. Risk register

| Risk | Likelihood | Impact | Mitigation | Owner task |
|---|---|---|---|---|
| Grader client fails our WebSocket handshake | Low | Critical | Plain `ws`, no Origin requirement, `types=ball`, tested with `wscat` and a raw client | 1.7 |
| Reconnect test finds a gap or duplicate | Medium | Critical | Buffer-then-flush, committed-before-publish, injected-race test, client dedupe | 1.7, 1.8 |
| Host free tier sleeps or expires before 31 Jan | Medium | Critical | Trial credit doesn't sleep but is finite ($4.71 on 24 Dec, ~10¢/day); no live load tests or extra replicas, weekly credit check, uptime monitor alerts if it stops | 0.8, 6.3 |
| Database fills before 31 Jan | Medium | High | ≥ 2 GB plan or 72 h retention flag | 0.8, 5.6 |
| Claude latency above budgets at `low` effort | Medium | Medium | Templates absorb misses; measure in 3.8; feed never waits | 3.1, 3.8 |
| Claude spend higher than expected | Medium | Medium | Per-agent budgets, connected-fan gate, Console spend limit | 3.1, 6.3 |
| Split-brain simulator during failover | Low | High | Postgres epoch fence in every ball transaction | 1.3, 4.5 |
| Contract drift between docs and code | Medium | High | zod schemas shared; contract tests from API §10; docs updated in the same commit | All |
| Scope overrun | High | Medium | Daily gates, cut lines, submit at 8 PM not 11:59 PM | §4, §6 |

---

## 8. Definition of done (every task)

- [ ] Behaviour matches the referenced doc sections; the doc is updated if anything changed.
- [ ] Tests added or updated at the right layer; CI green.
- [ ] No new lint-boundary violations, no raw hex in UI, no SDK import outside `ai/llm.ts`.
- [ ] Inputs validated with shared zod schemas; errors use the API envelope and codes.
- [ ] No secrets in code, logs or the client bundle.
- [ ] README updated per its "Keeping this README current" table.
- [ ] Deployed and checked on the live URL by the end of the day.

---

## 9. Working agreements

- **Branching:** commit straight to `main` and push after each task; `main` always deployable.
- **Commits:** small, frequent, Conventional Commits; the history should show the build growing day by day (graders score commits).
- **Reviews:** before merging, run `/code-review` on non-trivial changes.
- **Spending:** live AI evals and load tests against production are run deliberately, not on every push.
- **Docs:** the six design docs are living documents; any change to behaviour they describe updates them in the same commit.

---

## 10. Tracking

| Where | What |
|---|---|
| This file | Task checkboxes (`[ ]` → `[~]` → `[x]`) |
| README Progress | Day milestones and requirement status for readers and graders |
| README Changelog | One line per shipped change |
| Git history | The detailed record |

---

## 11. Submission checklist (PRD §18)

- [ ] Repo public, created after 21 Dec, with README.md and ARCHITECTURE.md at the root
- [ ] Live link is the single-origin URL; `/api/health`, `/ws?matchId=demo&since=0` and the UI work from a private window
- [ ] Signup works for a brand-new email; demo fan login in the README
- [ ] Match is live when checked from a phone on mobile data
- [ ] CI green; load and AI eval results in the README
- [ ] Host, database and Anthropic plans won't sleep, expire or hit limits before 31 Jan
- [ ] Every file can be explained line by line
