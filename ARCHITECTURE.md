# Krikbuzz Live — Architecture

How Krikbuzz Live is built: the runtime, the code structure, the data, the realtime and AI
pipelines, security, testing, deployment and how it scales. [PRD.md](PRD.md) says **what** the
product does and [DESIGN.md](DESIGN.md) says **how it looks**; this file says **how it works**.
Where this file is more specific than the PRD, this file wins; where they conflict on a public
contract (routes, status codes, message shapes), the PRD wins and this file must be fixed.

---

## 1. Architectural principles

These settle any decision the rest of the document doesn't cover.

1. **Balls are the source of truth.** Scoreboard, scorecard, leaderboard, stats and AI answers are all derived from the `balls` table. Anything else (Redis, in-memory state, `match_state`) is a cache or a snapshot that can be rebuilt from balls.
2. **Persist, then publish. Subscribe, then replay.** A ball is visible to a fan only after it is committed. A reconnecting socket is registered for live balls before the replay query runs. These two orderings are the whole reconnect guarantee.
3. **The database enforces invariants, not application code.** Unique `seq`, one prediction per fan per over, and the over lock are SQL constraints or single statements, so they hold under any concurrency and on any number of instances.
4. **Nothing slow sits on the ball's critical path.** LLM calls, push notifications, leaderboard writes and logging happen after the broadcast, asynchronously, with timeouts and fallbacks.
5. **The LLM phrases, it never computes.** Every number the AI says comes from SQL or the scoring engine, and a deterministic verifier rejects anything else.
6. **One pure scoring engine, shared by server and browser.** `applyBall(state, ball)` in `packages/shared` is the only place cricket rules live.
7. **Contracts are code.** Every request, response and WebSocket message has a zod schema in `packages/shared`; the server validates against it and the client parses with it. A contract change is a schema change and fails tests before it fails graders.
8. **Stateless instances.** Any app instance can serve any request or socket. Shared state lives in PostgreSQL (durable) or Redis (ephemeral, rebuildable). Exactly one instance runs the singleton jobs, chosen by a fenced Redis lock.
9. **Fail soft, never silent.** When Redis, an LLM or push is down, the feed keeps flowing; features degrade to templates or Postgres fallbacks, and `/api/health/details` says so.

---

## 2. System context

```mermaid
flowchart LR
  fan["Fan (mobile browser / PWA)"] -- HTTPS + WSS --> lb["Load balancer / nginx<br/>(TLS, /ws upgrade)"]
  grader["Grader test clients<br/>(plain WebSocket, HTTP)"] -- HTTPS + WSS --> lb
  admin["Admin"] -- HTTPS --> lb
  lb --> app1["App instance 1<br/>Next.js + Express + ws hub"]
  lb --> app2["App instance 2<br/>Next.js + Express + ws hub"]
  app1 & app2 --> pg[("PostgreSQL<br/>source of truth")]
  app1 & app2 <--> redis[("Redis<br/>pub/sub, locks, limits, ZSET")]
  app1 & app2 -. leader only .-> llm["Claude API<br/>(Anthropic)"]
  app1 & app2 -. leader only .-> push["Web Push services<br/>(VAPID)"]
```

| External actor | Talks to | Protocol |
|---|---|---|
| Fan / PWA | Single origin `https://<live-domain>` | HTTPS (pages, REST), WSS `/ws` |
| Grader clients | Same origin | REST contract + plain WebSocket |
| LLM providers | Leader instance (commentary, summary, push text) and any instance (moderation, Ask) | HTTPS, server-side keys only |
| Push services | Leader instance | Web Push (VAPID) |
| Uptime monitor | `/api/health`, `/match/demo` (UptimeRobot) | HTTPS every 5 min, email alerts |

---

## 3. Runtime topology

### 3.1 One process, one origin

Each app instance is **one Node.js process** that serves:

- the Next.js web app (via Next's custom-server request handler),
- the REST API under `/api/*` (Express),
- the WebSocket hub on `/ws` (`ws` library, attached to the same `http.Server`),
- background workers, of which the **singleton** ones (simulator, commentary, summaries, push, retention) run only on the current leader.

```mermaid
flowchart TB
  subgraph instance["App instance (Node 22, one process)"]
    http["http.Server :PORT"]
    http -->|"/api/*"| express["Express API"]
    http -->|"upgrade /ws"| hub["WS hub"]
    http -->|"everything else"| next["Next.js handler"]
    express --> services["Domain services"]
    hub --> bus["Bus (Redis pub/sub)"]
    services --> repos["Repositories (Drizzle)"]
    leader["Leader-only workers<br/>simulator · commentary · summary · push · retention"] --> services
    leader --> bus
  end
```

Why one origin and not Vercel + API: Vercel cannot hold WebSockets or run a forever-simulator, and one origin removes CORS and cookie problems (PRD §15).

### 3.2 Environments

| Environment | Shape | Purpose |
|---|---|---|
| Local dev | `pnpm dev`: one `tsx watch` server process hosting Next in dev mode, Postgres + Redis in Docker | Day-to-day work |
| Local prod-like | `docker compose up`: nginx + **2** app instances + Postgres + Redis | G1 proof, 2-instance tests, load tests |
| CI | GitHub Actions with Postgres and Redis service containers | Unit, contract, realtime, concurrency tests |
| Production | Railway (or Fly.io) in Singapore/Mumbai, 2 replicas, managed Postgres + Redis in the same region, never-sleep plan | The submitted live link, up until 31 Jan 2027 |

### 3.3 Singleton work and leader election

Only one instance may bowl balls. Leadership is a Redis lock **plus a fencing token in Postgres**, so a paused or partitioned old leader can never write a ball after a new leader takes over.

1. Every instance runs a `LeaderElector` loop every 1 s: `SET sim:leader:demo <instanceId> NX PX 10000`. (1 s, not 3 s: after a graceful handover, such as a deploy, the follower takes over within a second, so the gap between balls stays under the brief's 3 s; measured at 2.84 s worst case over four handovers at 2.5 s per ball.)
2. On acquiring, it takes a fencing token from Postgres, the system of record:
   `UPDATE matches SET leader_epoch = leader_epoch + 1 WHERE id = $matchId RETURNING leader_epoch` → `epoch`.
3. Renewal uses a Lua compare-and-extend (`if GET == instanceId then PEXPIRE`), never a blind `SET`.
4. Every ball transaction includes the fence:
   ```sql
   UPDATE matches
      SET last_seq = last_seq + 1
    WHERE id = $matchId AND leader_epoch = $epoch
   RETURNING last_seq;
   ```
   Zero rows means a newer leader has bumped the epoch: the transaction rolls back and this instance stops its workers immediately.
5. On losing the lock (renew fails), the instance stops all leader workers before doing anything else.
6. A new leader resumes from `match_state` and `matches.last_seq` in Postgres; there is no in-memory state to hand over. It schedules its first ball one interval after the previous leader's last ball (or at once if that has passed, never as a catch-up burst).
7. **Redis outage fallback:** if Redis is unreachable for more than 8 s (the lock's TTL), instances elect through a Postgres session advisory lock (`pg_try_advisory_lock(hashtext('sim:demo'))` on a dedicated connection) instead, and take a new epoch exactly as in step 2. The match keeps bowling without Redis, and the epoch fence still guarantees one writer when Redis returns and the electors switch back.

Takeover after a crash completes within 10 s (the 8 s lock expires, then one election round and one ball interval; `pnpm test:failover` measures it); the simulator watchdog (§8.4) covers the case where the leader is alive but stuck.

---

## 4. Tech stack

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript 5, `strict: true`, ESM everywhere | One `tsconfig.base.json` |
| Runtime | Node.js 22 LTS | Pinned in `.nvmrc` and `engines` |
| Package manager | pnpm workspaces | `pnpm-lock.yaml` committed |
| Web | Next.js 15 App Router, React 19, Tailwind CSS 4, Zustand | Tokens from DESIGN.md as CSS variables |
| API | Express 5, zod, `helmet`, `cors` | Thin routes, logic in services |
| Realtime | `ws` (native WebSocket) | Not Socket.IO: graders use plain WebSocket clients |
| Database | PostgreSQL 16 + Drizzle ORM + drizzle-kit migrations | `citext` extension for emails |
| Cache / bus | Redis 7 via `ioredis` | Pub/sub, locks, rate limits, ZSETs, budgets |
| Auth | `bcrypt` (cost 12), `jsonwebtoken` (HS256) | |
| LLM | Claude (`claude-opus-5-5`) via the official `@anthropic-ai/sdk`, behind one gateway | `p-queue` for concurrency; agent design in [AGENTS.md](AGENTS.md) |
| Push / PWA | `web-push`, Serwist | |
| Logging | `pino` + `pino-http` | JSON logs, request ids |
| Tests | Vitest, Supertest, `ws` client, Playwright, axe-core, Lighthouse CI | |
| Lint / format | ESLint (typescript-eslint, `eslint-plugin-boundaries`), Prettier | Boundaries enforce the dependency rules in §5.3 |
| Secrets scan | gitleaks | In CI |

---

## 5. Code structure

### 5.1 Repository layout

```
krikbuzz-live/
├─ apps/
│  ├─ server/                         # The one deployable: Express + ws + Next handler + workers
│  │  ├─ src/
│  │  │  ├─ main.ts                   # Composition root: build deps, start http, attach ws, start elector
│  │  │  ├─ config/
│  │  │  │  └─ env.ts                 # zod-parsed env; process exits on invalid config
│  │  │  ├─ http/
│  │  │  │  ├─ app.ts                 # Express app: helmet, cors, json limit, routers, error handler
│  │  │  │  ├─ errors.ts              # AppError, error codes, envelope { error: { code, message } }
│  │  │  │  ├─ validate.ts            # zod middleware for body / query / params
│  │  │  │  └─ middleware/
│  │  │  │     ├─ request-id.ts
│  │  │  │     ├─ require-auth.ts     # verify JWT, load user from DB, attach req.user
│  │  │  │     ├─ require-role.ts     # requireRole('admin') → 403
│  │  │  │     └─ rate-limit.ts       # Redis-backed limiter factory (per IP / per user)
│  │  │  ├─ modules/                  # One folder per domain; each has the same shape
│  │  │  │  ├─ auth/        routes.ts  service.ts  repo.ts  schemas.ts  tokens.ts  passwords.ts
│  │  │  │  ├─ matches/     routes.ts  service.ts  repo.ts
│  │  │  │  ├─ balls/       routes.ts  service.ts  repo.ts  mapper.ts   # row → wire Ball shape
│  │  │  │  ├─ predictions/ routes.ts  service.ts  repo.ts  scoring.ts
│  │  │  │  ├─ leaderboard/ routes.ts  service.ts  store.ts             # Redis ZSET + PG fallback
│  │  │  │  ├─ forecast/    routes.ts  service.ts  repo.ts              # fan forecast: one vote per fan per game
│  │  │  │  ├─ results/     routes.ts  service.ts  repo.ts              # earlier games' results
│  │  │  │  ├─ chat/        routes.ts  service.ts  repo.ts  moderation/{local-filter.ts, word-lists.ts}
│  │  │  │  ├─ ask/         routes.ts  service.ts  tools.ts  planner.ts  answerer.ts
│  │  │  │  ├─ summary/     routes.ts  service.ts  facts.ts
│  │  │  │  ├─ push/        routes.ts  service.ts  repo.ts
│  │  │  │  ├─ admin/       routes.ts                                   # /simulate → sim control
│  │  │  │  └─ health/      routes.ts
│  │  │  ├─ realtime/
│  │  │  │  ├─ hub.ts                 # Per-match socket sets, replay-then-live, fan-out
│  │  │  │  ├─ connection.ts          # Per-socket state machine (replaying → live → closed)
│  │  │  │  ├─ upgrade.ts             # Validate matchId/since/types/token before accepting upgrade
│  │  │  │  ├─ heartbeat.ts           # 25 s ping, terminate on missed pong
│  │  │  │  └─ bus.ts                 # Bus interface; RedisBus and InProcessBus implementations
│  │  │  ├─ sim/
│  │  │  │  ├─ simulator.ts           # Tick loop, drift-free setTimeout chain, admin controls
│  │  │  │  ├─ outcome-model.ts       # Seeded PRNG + weighted outcomes with context
│  │  │  │  ├─ ball-writer.ts         # The one transaction: fence, seq, insert, state, predictions
│  │  │  │  ├─ roster.ts              # Fictional players, bowler rotation
│  │  │  │  └─ watchdog.ts
│  │  │  ├─ ai/
│  │  │  │  ├─ llm.ts                 # complete(): provider chain, timeout, circuit breaker, budget
│  │  │  │  ├─ verifier.ts            # Number + name grounding check
│  │  │  │  ├─ commentary.ts          # Queue worker: prompt, verify, template fallback, broadcast
│  │  │  │  ├─ templates/commentary.ts  templates/answers.ts  templates/summary.ts
│  │  │  │  └─ prompts/               # Versioned prompt text files, loaded at boot
│  │  │  ├─ jobs/
│  │  │  │  ├─ leader.ts              # LeaderElector (lock + fencing epoch)
│  │  │  │  ├─ wicket-push.ts
│  │  │  │  └─ retention.ts
│  │  │  ├─ db/
│  │  │  │  ├─ client.ts              # pg Pool (app role) + read-only pool (ai_ro role)
│  │  │  │  ├─ schema.ts              # Drizzle schema (all tables, constraints, indexes)
│  │  │  │  ├─ migrations/            # drizzle-kit output, committed, never edited after merge
│  │  │  │  └─ seed.ts                # Teams, players, demo match, demo fan, admin from ADMIN_EMAILS (CLI: src/seed-cli.ts)
│  │  │  ├─ redis/
│  │  │  │  ├─ client.ts              # Two connections: commands + subscriber
│  │  │  │  ├─ keys.ts                # Every Redis key built here, nowhere else
│  │  │  │  └─ scripts/               # Lua: renew-lock, lb-apply-over (rate-limit Lua lives in redis/rate-limit.ts)
│  │  │  └─ observability/
│  │  │     ├─ logger.ts              # pino, redaction of tokens/passwords/query token
│  │  │     └─ metrics.ts             # In-process counters and histograms for /health/details
│  │  └─ test/
│  │     ├─ contract/  realtime/  concurrency/  ai/  helpers/
│  │     └─ setup.ts                  # Fresh schema per test file, Redis FLUSHDB
│  └─ web/                            # Next.js app (built by `next build`, served by apps/server)
│     ├─ app/
│     │  ├─ layout.tsx                # Fonts, theme attribute, skip link, providers
│     │  ├─ page.tsx                  # / match list (RSC + revalidate 5 s)
│     │  ├─ match/[id]/page.tsx       # Match centre shell (client component tree)
│     │  ├─ login/page.tsx  signup/page.tsx  admin/page.tsx  offline/page.tsx
│     │  └─ sw.ts                     # Serwist service worker
│     ├─ components/
│     │  ├─ scoreboard/  ScoreHeader.tsx  OverStrip.tsx  DeliveryChip.tsx  ConnectionPill.tsx
│     │  ├─ feed/        FeedList.tsx  FeedRow.tsx  OverEndRow.tsx  SummaryCard.tsx
│     │  ├─ scorecard/   predict/  leaderboard/  chat/  ask/
│     │  └─ ui/          Button.tsx  Tabs.tsx  Sheet.tsx  Toast.tsx  Skeleton.tsx  Icon.tsx
│     ├─ lib/
│     │  ├─ ws-client.ts              # Reconnect state machine, dedupe, gap fill
│     │  ├─ api.ts                    # Typed fetch wrapper using shared zod schemas
│     │  ├─ auth.ts                   # Token storage, session hook
│     │  ├─ offline-store.ts          # IndexedDB snapshot + scorecard
│     │  ├─ announcer.ts              # aria-live queue (wickets, boundaries, over ends)
│     │  └─ voice.ts                  # SpeechRecognition / speechSynthesis wrappers
│     ├─ stores/
│     │  ├─ match-store.ts            # Zustand: balls by seq, derived scoreboard via applyBall
│     │  ├─ session-store.ts  chat-store.ts  prediction-store.ts
│     ├─ styles/
│     │  ├─ tokens.css                # DESIGN.md tokens as CSS variables per theme
│     │  └─ globals.css
│     └─ e2e/                         # Playwright specs + axe
├─ packages/
│  └─ shared/                         # Pure TypeScript, no I/O, runs in Node and browser
│     ├─ src/
│     │  ├─ scoring/
│     │  │  ├─ apply-ball.ts          # applyBall(state, ball) → state
│     │  │  ├─ state.ts               # InningsState, initial state, overs display, run rate
│     │  │  └─ scorecard.ts           # Batting/bowling cards from a ball list
│     │  ├─ predictions/buckets.ts    # bucketOf(runs), pointsFor(predicted, actual)
│     │  ├─ schemas/
│     │  │  ├─ api.ts                 # Request/response schemas for every route
│     │  │  ├─ ws.ts                  # Discriminated union of every WS message type
│     │  │  └─ common.ts              # Ids, seq, bucket enum, error envelope
│     │  └─ constants.ts              # Limits: chat 280, ask 300, rate windows, etc.
│     └─ test/                        # applyBall edge cases, buckets, schema round-trips
├─ scripts/
│  ├─ load-ws.ts                      # N-client latency + gap + duplicate test
│  └─ eval-ask.ts                     # 20-question grounding eval
├─ infra/
│  ├─ nginx.conf                      # Upstream of 2 instances, WS upgrade headers
│  └─ Dockerfile                      # Multi-stage: deps → build shared/web/server → slim runtime
├─ .github/workflows/  ci.yml  nightly.yml
├─ docker-compose.yml
├─ .env.example  .nvmrc  pnpm-workspace.yaml  tsconfig.base.json  eslint.config.js
├─ PRD.md  DESIGN.md  ARCHITECTURE.md  README.md
```

### 5.2 Module shape (server)

Every domain module follows the same four layers, so any file is easy to find and explain:

| File | Responsibility | May import |
|---|---|---|
| `routes.ts` | HTTP only: path, middleware, zod validation, call service, map result to status code | its own `service`, `http/*`, `shared/schemas` |
| `service.ts` | Business rules and orchestration; no `req`/`res` | its own `repo`, other modules' **services**, `bus`, `redis/keys`, `shared` |
| `repo.ts` | SQL via Drizzle; returns plain typed objects | `db/*` only |
| `schemas.ts` | Module-private schemas (public ones live in `shared`) | `zod`, `shared` |

Services receive dependencies through a factory (`createChatService({ repo, bus, llm, limiter, clock })`) built once in `main.ts`. No module reads `process.env` or creates its own DB/Redis client; that makes every service testable with fakes and keeps config in one place.

### 5.3 Dependency rules (enforced by ESLint boundaries)

```
packages/shared   ← imported by everything, imports nothing of ours
apps/web          → shared only (never server code)
apps/server
  http/routes     → services
  services        → repos, other services, realtime/bus, ai/llm, redis
  repos           → db
  realtime/hub    → bus, balls service (replay), shared/schemas
  sim             → ball-writer → repos; publishes via bus
  ai              → llm, verifier, read-only repos
```

- No cycles between modules. If two services need each other, extract the shared piece or communicate through the bus.
- Nothing outside `db/` imports `drizzle-orm` directly; nothing outside `redis/` builds a key string.
- `packages/shared` must stay pure (no `fs`, `net`, `Date.now()` inside scoring) so the browser and server compute identical scores.

---

## 6. Data architecture

### 6.1 Schema

The full DDL, indexes, hot-path SQL and data lifecycle are in [DATABASE.md](DATABASE.md), which is
the authoritative schema. In summary:

| Table | Role | Key guarantees |
|---|---|---|
| `users` | Accounts (`citext` email, bcrypt hash, `role` default `fan`) | `UNIQUE(email)`, role `CHECK` |
| `teams`, `players` | Fictional reference data, cached in memory | 11 players and 5 bowlers per team |
| `matches` | Match config, `last_seq` allocator, `game_no`, `leader_epoch` fence | One row per match, locked by each ball |
| `match_state` | Live snapshot incl. `last_ball_over` (the over lock) and `rng_state` | Updated in the ball transaction |
| `balls` | Append-only ledger; wicket stored as columns; `score` jsonb is the post-ball scoreboard | `PK(match_id, seq)`, cricket-rule `CHECK`s, generated `total_runs` |
| `predictions` | One per fan per over; `open` / `scored` / `void` | `UNIQUE(user_id, match_id, game_no, innings, over)` |
| `forecasts` | Fan forecast: who a fan backs to win a game | `PK(match_id, game_no, user_id)`; written only in the first innings, checked in the same statement |
| `chat_messages` | Chat with moderation status, `author_name` snapshot | Partial keyset index on visible messages |
| `innings_summaries` | AI summary + 3 highlights | `PK(match_id, game_no, innings)` (idempotent) |
| `push_subscriptions` | Web Push endpoints | `UNIQUE(endpoint)` |

- `seq` never resets across game loops; `game_no` partitions loops, so a reconnecting client's `since` is always valid.
- `match_state.rng_state` makes the simulator deterministic across leader takeovers.

### 6.2 Database roles

| Role | Grants | Used by |
|---|---|---|
| `krikbuzz_app` | `SELECT/INSERT/UPDATE` on app tables; no DDL | API, hub, workers |
| `krikbuzz_migrate` | DDL | Migration step at deploy only |
| `krikbuzz_ai_ro` | `SELECT` on `balls`, `players`, `teams`, `matches`, `match_state`, `innings_summaries` only; read-only transactions; `statement_timeout = 2s` | Ask tools, summary facts, commentary context |

Ask-the-match tools physically cannot write or read `users`/`chat_messages`, even if a prompt injection convinced the model to try.

### 6.3 Redis keyspace

All keys are built in `redis/keys.ts`. Redis holds nothing that cannot be rebuilt from Postgres or safely lost.

| Key | Type | TTL | Purpose |
|---|---|---|---|
| `match:{id}` | pub/sub channel | — | Ball and event fan-out between instances |
| `sim:leader:{id}` | string | 8 s | Leader lock (value = instanceId) |
| `lb:{id}:all`, `lb:{id}:game:{n}` | ZSET | game key 7 d | Leaderboard scores |
| `lb:{id}:applied:{game}:{inn}:{over}` | string | 7 d | Idempotency marker for applying an over's points |
| `rl:chat:{userId}` | ZSET | 10 s | Sliding window, 5 / 10 s |
| `rl:ask:{userId}`, `rl:login:{ip}`, `rl:signup:{ip}` | ZSET | window | Other limits |
| `llm:budget:{budget}:{yyyy-mm-dd}` | counter | 48 h | Daily Claude calls per budget (commentator, moderator, ask, summary), IST date |
| `llm:breaker:claude`, `llm:breaker:claude:probe` | hash, string | 1 d, 30 s | Circuit-breaker state shared across instances; the half-open probe lock |
| `ws:sockets` | hash | entries stale after 15 s | Open WebSockets per instance (`count:updatedAtMs`), summed for the commentator's connected-fan gate |

### 6.4 Migrations and seed

- `drizzle-kit generate` produces SQL migrations committed to `db/migrations`. Migrations are forward-only and additive during the contest; a destructive change ships in two deploys (add + backfill, then drop).
- Deploy runs migrations once as a release step (`pnpm db:migrate`) with the migrate role, before new instances start.
- `pnpm seed` is idempotent: teams, 22 fictional players, the `demo` match, a demo fan, and admins from `ADMIN_EMAILS`.

### 6.5 Retention

At one ball per 2.5 s the `balls` table grows ~35k rows/day (~1.4M by 31 Jan), which fits comfortably in a small Postgres plan with the indexes above. The `retention` job (leader-only, hourly) is **off by default**; when enabled it deletes games older than 72 h, and `/balls` returns `truncatedBefore` when `since` is below the retained window (PRD §5).

---

## 7. Realtime architecture

### 7.1 Write path: persist, then publish

```mermaid
sequenceDiagram
  participant Sim as Simulator (leader)
  participant PG as PostgreSQL
  participant R as Redis pub/sub
  participant H1 as Hub (instance 1)
  participant H2 as Hub (instance 2)
  participant Q as Commentary queue
  Sim->>PG: BEGIN; fence + seq++; SELECT match_state FOR UPDATE
  Sim->>Sim: applyBall(state, delivery) (shared engine)
  Sim->>PG: INSERT ball; UPDATE match_state; lock/score/void predictions; COMMIT
  Sim->>R: PUBLISH match:demo {ball}
  R-->>H1: ball
  R-->>H2: ball
  H1->>H1: stringify once, send to every live socket
  H2->>H2: stringify once, send to every live socket
  Sim->>Q: enqueue commentary(seq) (async, never awaited by the tick)
```

`ball-writer.ts` owns the single transaction. In one commit it:

1. Applies the fence and allocates `seq` (§3.3).
2. Locks `match_state` (`FOR UPDATE`) and computes the new state with `applyBall`.
3. Inserts the ball with its post-ball `score`.
4. Updates `match_state`.
5. If the ball completes an over: scores that over's predictions with one `UPDATE … SET points = CASE …, status = 'scored'`.
6. If the ball ends the innings mid-over: sets that over's open predictions to `void`.

Then, after commit, it publishes the ball and any derived events (`over_end`, `prediction_window`, `innings_end`, `game_start`) in order on the same channel (`sim/events.ts` builds them; the simulator's `onBall` publishes them). Publishing never blocks or fails the tick: if Redis is down the message is dropped and logged, and hubs recover the ball from Postgres (§7.3). Because Redis delivers messages from one connection in order and only the leader publishes, every hub sees events in `seq` order.

### 7.2 Connect path: subscribe, then replay, then flush

```mermaid
sequenceDiagram
  participant C as Client
  participant H as Hub
  participant PG as PostgreSQL
  C->>H: GET /ws?matchId=demo&since=1840 (upgrade)
  H->>H: validate params, register socket as REPLAYING (live balls → per-socket buffer)
  H->>PG: SELECT balls WHERE seq > 1840 ORDER BY seq LIMIT 500 (repeat until done)
  H-->>C: ball 1841 … ball 1850 (lastSent = 1850)
  H->>H: drain buffer: send only seq > lastSent
  H->>H: switch socket to LIVE
  H-->>C: live balls from here on
```

- Without `since`, the hub sends one `snapshot` (`state` + last 12 balls) and goes live.
- Replay is paged (500 rows per query) and respects backpressure: the hub waits for `bufferedAmount` to drop below 256 KB between pages.
- The per-socket buffer is capped at 2,000 messages; overflow closes the socket with 4008 and the client simply reconnects with its `since`.
- `since` larger than the current `last_seq` is not an error: the socket goes live and receives balls above `since` (the hub counts `since` as already sent).
- The upgrade pauses reading the socket until the hub has registered it, so a `ping` sent the moment the socket opens is answered, not dropped.

### 7.3 Hub internals

- `Map<matchId, Set<Connection>>`. A `Connection` holds `state` (`replaying` | `live`), `lastSent`, `buffer`, `userId?`, `types` filter, and heartbeat flags.
- **Fan-out:** for each bus message, `JSON.stringify` once and `socket.send(str)` to each live connection; sockets over 1 MB `bufferedAmount` are closed with 4008 (slow-consumer protection).
- **Gap guard on the bus:** the hub tracks `lastBroadcastSeq` per match. If a bus message arrives with `seq > lastBroadcastSeq + 1` (for example, after a Redis reconnect dropped messages), the hub first reads the missing balls from Postgres and broadcasts them in order. Pub/sub loss can therefore delay a ball but never drop one. While the bus is disconnected, each hub polls Postgres every 1 s for `seq > lastBroadcastSeq` and broadcasts what it finds, so fans on every instance keep getting balls during a Redis outage.
- **Personal events** (`prediction_result`) are sent only to connections with a verified `userId`, looked up through a `Map<userId, Set<Connection>>`. The leader publishes one bus-only `prediction_results` bundle per ball that settles predictions (scored at an over end, voided at an innings end or admin reset); every hub splits it and sends each signed-in user only their own result, so user ids never reach other fans and one over costs one bus message, not one per predictor. `types=ball` sockets get none.
- **`types=ball`:** when present, the connection receives only `ball` messages (PRD §7).
- **Heartbeat:** ping every 25 s; terminate on a missed pong. Client `{"type":"ping","t":…}` gets `{"type":"pong","t":…,"serverTs":…}` (used by the load script's clock-offset measurement). All other client messages are ignored; messages over 1 KB close the socket (1009).
- `perMessageDeflate: false`; connections without an `Origin` header are allowed.

### 7.4 Close codes

| Code | Meaning |
|---|---|
| 4400 | Bad query params (`since` not a non-negative integer, unknown `types`) |
| 4404 | Unknown match |
| 4008 | Slow consumer / buffer overflow: reconnect with `since` |
| 1001 | Server shutting down (deploy): reconnect with `since` |

An invalid or expired `token` never closes the socket: the connection is treated as anonymous and gets the public feed, because the token only adds personal events (PRD §13).

### 7.5 Graceful shutdown

On `SIGTERM`: stop accepting new HTTP and WS connections, release the leader lock if held (so takeover is immediate, not 8–10 s), finish the in-flight ball transaction, close sockets with 1001, drain the commentary queue for up to 5 s, close pools, exit. Clients reconnect to the other instance with `since` and miss nothing.

### 7.6 Client realtime (apps/web/lib/ws-client.ts)

A small state machine: `connecting → replaying → live → reconnecting → offline`.

- `lastSeq` kept in memory and `localStorage`; any ball with `seq <= lastSeq` is dropped.
- A ball with `seq > lastSeq + 1` triggers `GET /balls?since=lastSeq` before it is applied.
- Backoff 0.5 s doubling to 10 s, ±50% jitter; immediate retry on `online` and `visibilitychange → visible`.
- The connection pill in DESIGN.md is a direct view of this state (Live / Reconnecting / Caught up N balls / Offline).

---

## 8. Simulator and scoring engine

### 8.1 Scoring engine (`packages/shared/scoring`)

`applyBall(state: InningsState, delivery: Delivery, bowlerId: string): { state, ball, events }` is pure and deterministic; input that breaks the laws throws `ScoringError` rather than producing an impossible scoreboard. It implements PRD §8 exactly: legal-ball overs, wides and no-balls not advancing the over, byes/leg byes to extras, strike rotation, end-of-over swap, new batter at the dismissed end, innings end at overs limit / 10 wickets / target passed (mid-over allowed), run rate to 2 decimals (`0.00` before the first legal ball), required rate in the chase, and run outs on wides. It returns the events the ball caused (`over_end`, `innings_end`, `game_end`) so the writer never re-derives them.

The browser uses the same function to build the scorecard from balls, so the two can never disagree.

### 8.2 Tick loop

- `setTimeout` chained from the **scheduled** time (`next = start + n × interval`), not `setInterval`, so drift never accumulates; interval from `BALL_INTERVAL_MS` (default 2500, admin range 1000–3000).
- Innings breaks, game end and the next loop's first ball happen between two ticks: no pause ever exceeds the interval.
- Outcome model: seeded PRNG (state persisted in `match_state.rng_state`) with PRD §8 weights and last-over / required-rate adjustments. Bowler rotation from 5 bowlers, never consecutive overs.

### 8.3 Admin control

`POST /api/matches/:id/simulate` (admin only) applies `pause | resume | step | speed | reset | force` via the leader. Non-leader instances forward the command on Redis channel `sim:control:{id}`; the leader acknowledges on a reply channel within 2 s or the API returns 503. `pause` auto-resumes after 60 s.

### 8.4 Watchdog

If no ball has committed for `2 × interval + 1 s` (6 s at default speed), the leader restarts its tick loop and logs an error; if that fails twice, it releases the lock so another instance takes over. `/api/health/details` reports `lastBallAgeMs`.

---

## 9. Predictions and leaderboard

- **Insert** is one statement that takes a `FOR SHARE` lock on `match_state` and accepts only overs after `last_ball_over` ([DATABASE.md §5.3](DATABASE.md)). This closes a gap in the PRD's `NOT EXISTS` version, whose snapshot can miss a ball committed milliseconds later. No row → 409 `OVER_LOCKED`; unique violation `23505` → 409 `PREDICTION_EXISTS`. Because balls are committed before broadcast, a fan who has seen an over's first ball can never predict it.
- **Valid targets:** any not-yet-started over of the current innings, or over 0 of the next innings; validated in the service before the insert so bad `innings`/`over` values return 400, not 409.
- **Scoring and voiding** happen inside the ball transaction (§7.1), so they are atomic with the ball that caused them and happen exactly once.
- **Leaderboard projection:** after commit, the leader runs `lb-apply-over.lua`, which checks the `lb:…:applied:…` marker, then `ZINCRBY`s every scored user on `all` and `game:{n}` keys in one atomic script. Re-running it is harmless.
- **Rebuild:** on becoming leader, and when the leader's next over finds the `all` ZSET missing (the Lua script returns -1 instead of incrementing an empty key), the leaderboard is rebuilt from `SUM(points)` in Postgres in one `MULTI`. Only the leader writes, on one serial chain, so a rebuild and an over's increments never interleave; a rebuild also marks overs scored in the last 10 minutes as applied, so an over still in flight from a previous leader can't be added twice. `GET /leaderboard` reads Redis when the board exists and otherwise (missing key, Redis down) ranks straight from Postgres; readers never write.
- **Ranking ties:** points desc, exact hits desc, earliest first prediction asc. The ZSET stores points only; the service takes the top 50 by points from Redis, breaks ties with a small Postgres lookup (exact hits, first prediction time) and caches the ranked result for 2 s. Packing tie-breakers into one floating-point score would be fragile.
- **Broadcasts:** `leaderboard` (top 20) to everyone, `prediction_result` to each connected predictor.
- **Fan forecast:** a separate, simpler vote: one pick per fan per game, changeable in the first innings. The upsert reads `match_state` `FOR SHARE` in the same statement, like the prediction insert, so a vote racing the first ball of innings 2 is refused (409 `FORECAST_CLOSED`) rather than slipping in. Counts are read straight from Postgres (`forecasts_tally_idx`); no Redis projection, since the page re-reads it every 20 s ([DATABASE.md §5.9](DATABASE.md)).

---

## 10. Chat pipeline

Five gates, cheapest first (PRD §10):

```
auth (401) → validate + sanitise (400) → rate limit, Redis Lua (429 + Retry-After)
  → local filter < 1 ms (422) → LLM classifier, 1.5 s timeout (422)
  → persist → publish {type:"chat"} → 201
```

- The rate limiter is one Lua script (`ZREMRANGEBYSCORE` + `ZCARD` + conditional `ZADD`), so two instances can never both admit the 6th message. Blocked attempts count toward the limit.
- The local filter normalises (NFKC, lowercase, zero-width characters and `*` inside words dropped, leetspeak map, single-letter runs joined so `f.u.c.k` becomes one word, repeats collapsed) before matching short English, romanised Hindi/Bengali and Devanagari/Bengali-script lists; links, phone numbers, email addresses and betting brands are blocked here too. False positives are avoided by design rather than by phrase lists: no term is a substring match, two words are joined only for long terms ("madar chod", not "Pak is"), words that collide with cricket talk are left out ("chakka", "bal"), and a few names are allow-listed (Dickwella, Randiv).
- Chat events travel on the same bus as match events, without `atSeq`: the hub fans them out to every socket of the match except `types=ball` ones, and the browser hands them over at once instead of waiting for a ball.
- LLM timeout or error → publish anyway (the local filter passed), mark `moderation_source = llm_async`, re-check in the background; a later fail sets `status = removed` and broadcasts `chat_removed`.
- Blocked messages are stored for audit, never broadcast. Clients render text only (no HTML).
- `GET /chat?before=` is an ordered index walk (the partial feed index, or the primary key backwards while there is one match), 50 per page.

---

## 11. AI subsystem

### 11.1 `llm.ts`: the only door to a model

The full agent design (roster, prompts, model settings, tools, evals, costs) is in
[AGENTS.md](AGENTS.md) Part A; this section is the summary.

```ts
complete<T>({ agent, promptVersion, system, messages, output?: ZodType<T>, tools?, signal }): Promise<AgentResult<T>>
```

- One provider, Claude, through `@anthropic-ai/sdk`; per-agent model, `effort`, timeout and retries from AGENTS.md §3. No `temperature` (rejected by current models); JSON via structured outputs validated with zod; server-side refusal fallbacks enabled.
- Circuit breaker in Redis (opens after 5 consecutive failures, half-opens after 30 s), shared by all instances.
- Daily budget counter in Redis per `purpose`; commentary stops at its budget and falls back to templates; Ask and moderation have separate budgets so commentary can never starve them.
- User text is always wrapped in delimiters and labelled as data; prompts live in versioned files under `ai/prompts/` so changes show up in review.
- Every call logs `purpose`, provider, latency, outcome and token counts, never the prompt text of user messages.

### 11.2 Verifier

`verify(output, facts)` extracts every number (normalising `9.5`/`9.50`, `141/4`, `16.3`) and every capitalised name token from the output and requires each to appear in the facts. Used by commentary, Ask and summaries. It is the guarantee behind "the AI never invents a number".

### 11.3 Commentary (M6a)

Leader-only `p-queue` (concurrency 4, 3 s timeout). Runs only while at least one socket is connected (hub publishes a connected-count to Redis). Input is the ball JSON plus names and score after the ball; output is verified, else a template from 40+ variants. Result: `UPDATE balls SET commentary, commentary_source`, then publish `{type:"commentary", seq, text, source}`. The ball broadcast never waits for any of it.

### 11.4 Ask the match (M6b)

```mermaid
flowchart LR
  q["Question ≤ 300 chars<br/>rate limit 10/min"] --> plan["Planner LLM<br/>function calling, fixed tool list"]
  plan -- no tool fits --> refuse["Refusal template"]
  plan -- tool calls --> tools["SQL tools<br/>(ai_ro role, current game)"]
  tools --> answer["Answerer LLM<br/>facts only, 1–2 sentences"]
  answer --> verify{"Verifier"}
  verify -- pass --> out["{answer, asOfSeq}"]
  verify -- fail --> tmpl["Deterministic template<br/>from the same facts"] --> out
```

- Tools (PRD §11b) are typed functions with zod-validated arguments, parameterised SQL, and a fixed `asOfSeq` snapshot (all tools in one request read `WHERE seq <= asOfSeq`), so an answer is internally consistent even while balls keep arriving.
- At most 3 tool calls per question; unknown tool names or bad arguments → refusal.
- Answers are cached per normalised question and `asOfSeq` for 10 s.

### 11.5 Innings summary (G2)

On `innings_end`, the leader builds a facts pack in SQL, asks for `{summary, highlights[3]}` JSON, validates with zod and the verifier, falls back to a template, stores it in `innings_summaries` (idempotent on PK) and publishes `innings_summary`.

---

## 12. API layer

### 12.1 Conventions

[API.md](API.md) is the full reference for every route, object, error code, rate limit and
WebSocket message; this section covers only how the API layer is built.

- Routes, request bodies, responses and status codes are exactly PRD §6. `GET /api/health` returns exactly `{"status":"ok"}`.
- Every route declares zod schemas for `params`, `query` and `body` (from `packages/shared/schemas/api.ts`); unknown body keys are stripped, so `role` in a signup body is silently ignored.
- One error envelope everywhere: `{ "error": { "code": "OVER_LOCKED", "message": "…" } }`. Error codes are a closed enum in `shared`. The final error handler maps `AppError` → status, zod errors → 400 `VALIDATION_FAILED`, and anything else → 500 `INTERNAL` with no stack in the body.
- 401 for a missing/invalid/expired token, 403 for a valid token without the role.
- JSON body limit 10 KB; `since`, `over`, `innings`, `limit` coerced to non-negative integers or 400.
- `Cache-Control: no-store` on authenticated responses; `public, max-age=1` on `/matches` and `/balls` so a CDN can absorb cold starts later.

### 12.2 Route map

| Route | Module | Middleware chain |
|---|---|---|
| `GET /api/health`, `/api/health/details` | health | — (details: `requireRole('admin')` or `HEALTH_TOKEN`) |
| `POST /api/auth/signup`, `/login` | auth | `rateLimit(ip)`, `validate` |
| `GET /api/matches`, `/:id`, `/:id/balls` | matches, balls | `validate` |
| `POST /api/matches/:id/predictions`, `GET …/predictions/me` | predictions | `requireAuth`, `validate` |
| `GET /api/matches/:id/leaderboard` | leaderboard | optional auth (for `me`) |
| `GET/POST /api/matches/:id/forecast` | forecast | optional auth on GET; `requireAuth`, `rateLimit(user)`, `validate` on POST |
| `GET /api/matches/:id/results` | results | `validate` |
| `POST/GET /api/matches/:id/chat` | chat | `requireAuth` + limiter on POST |
| `POST /api/matches/:id/ask` | ask | `requireAuth`, `rateLimit(user)` |
| `GET /api/matches/:id/summary` | summary | `validate` |
| `POST /api/matches/:id/simulate` | admin | `requireAuth`, `requireRole('admin')` |
| `POST /api/push/subscribe` | push | `requireAuth`, `validate` |

---

## 13. Security architecture

### 13.1 Controls

| Area | Control |
|---|---|
| Passwords | bcrypt cost 12, min 8 chars, max 128 (bcrypt input cap), never logged or returned |
| Tokens | JWT HS256, 256-bit `JWT_SECRET`, claims `sub`, `role`, `ver`, `iss`, `aud`, `iat`, `exp` (24 h); `requireAuth` reloads the user each request and compares `ver` with `users.token_version`, so role changes, deletions, password changes and "sign out everywhere" apply immediately. Details in AUTHENTICATION.md |
| Roles | Signup always `fan`; admins only via `ADMIN_EMAILS` or `pnpm seed:admin`; server-side `requireRole` on every admin route |
| Login | Same 401 message and similar timing for unknown email and wrong password (compare against a dummy hash) |
| Abuse limits | login 10/min/IP, signup `SIGNUP_RATE_LIMIT`/min/IP (default 30; PRD suggests 5, kept configurable so single-IP grader suites aren't throttled), chat 5/10 s/user, ask 10/min/user; Redis-backed; `trust proxy` set to the exact hop count so IPs are real |
| HTTP headers | `helmet` on `/api` (HSTS, nosniff, `Referrer-Policy: strict-origin-when-cross-origin`). Pages, which Next serves itself, get theirs from `apps/web/middleware.ts` (`lib/security-headers.ts`): a CSP with a fresh nonce per request (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `connect-src 'self' wss:`, `frame-ancestors 'none'`, `object-src 'none'`), HSTS over https, nosniff, the same referrer policy, `X-Frame-Options: DENY` and a `Permissions-Policy` that allows only the microphone (voice Ask). Pages render per request so Next can stamp the nonce on its scripts; `e2e/security-headers.spec.ts` fails on any CSP violation |
| CORS | Same-origin by default; allowlist from `PUBLIC_ORIGIN` only |
| WebSocket | Params validated before upgrade; 1 KB inbound cap; client messages ignored except `ping`; per-IP connection cap (2,000, `WS_MAX_PER_IP`; high enough for single-IP load tests of 1,000 clients) to blunt floods; token in query is redacted from all logs |
| SQL | Drizzle parameterised queries only; no string-built SQL; AI tools on the read-only role with a statement timeout |
| LLM | Delimited user input, JSON outputs validated, no tool can write, keys only on the server, budgets and breakers prevent cost runaways |
| XSS | React escaping only; no `dangerouslySetInnerHTML`; chat and AI text rendered as text |
| Secrets | `.env` git-ignored, `.env.example` committed, gitleaks in CI, host secret store in production |
| Dependencies | `pnpm audit` in CI (fail on high), Renovate/Dependabot weekly |
| Push | VAPID private key server-only; subscriptions tied to a user; dead endpoints (404/410) deleted |

### 13.2 Threat model (top risks)

| Threat | Mitigation |
|---|---|
| Role escalation at signup (mass assignment) | Body schema strips `role`; contract test sends `role: "admin"` and asserts `fan` |
| Fan calls `/simulate` | `requireRole('admin')` → 403; contract test |
| Predicting after seeing the first ball | Single-statement insert with `NOT EXISTS` over committed balls; persist-before-publish |
| Duplicate prediction under race | `UNIQUE` constraint → 409 |
| Chat spam across two instances | Atomic Lua limiter in shared Redis |
| Prompt injection in chat / Ask | Data delimiters, classifier-only output schema, read-only tools, verifier, refusal path; eval fixtures include injection attempts |
| AI stating invented stats | Tools + verifier + template fallback; 20-question eval in CI |
| Split-brain simulator | Fenced leader epoch checked inside the ball transaction |
| Slow or malicious WS clients | Backpressure close (4008), inbound size cap, per-IP connection cap |
| Credential stuffing | Per-IP login limit, uniform errors, bcrypt cost |
| Secret leakage | gitleaks, log redaction, no keys in the browser bundle (checked in CI by grepping `.next` output) |

---

## 14. Frontend architecture

### 14.1 Rendering model

- `/` is a React Server Component that fetches `/matches` server-side (internal call, `revalidate: 5`).
- `/match/[id]` renders a server shell (header skeleton, tabs) and hydrates a client tree that owns the WebSocket. Initial data comes from the WebSocket `snapshot`, so the page shows a score within one round trip.
- `/admin` is client-side, guarded in the UI and, authoritatively, on the server.

### 14.2 State

| Store | Holds | Notes |
|---|---|---|
| `match-store` | Recent balls (ascending, last 300), over-end / innings / game events, the latest Match `state`, `connection` state | The score comes from the newest ball; batter and bowler figures come from the server's `state` message (API §5.3), because a wire ball doesn't carry enough to rerun `applyBall` in the browser. The full scorecard tab will fold an innings' balls with the shared `buildScorecard` |
| `session-store` | Token, user, theme, announce-every-ball setting | Token in `localStorage`; sent as `Authorization: Bearer` and as WS `token` |
| `prediction-store` | Current window, my predictions, results, leaderboard | |
| `chat-store` | Messages (capped at 500 in memory), composer state, 429 countdown | |

Components subscribe to narrow selectors so a new ball re-renders the header and the top feed row, not the whole page. The feed and chat are virtualised.

### 14.3 Design system implementation

- DESIGN.md tokens become CSS variables in `styles/tokens.css` under `:root[data-theme="night"]` / `[data-theme="day"]`, mapped into Tailwind's theme. Components never contain hex values. One derived token, `on-outcome`, holds the text colour on four, six and wicket fills (on-accent at night, white by day, as DESIGN.md's chip table says).
- Wire types (`WireBall`, `MatchState`, every WebSocket message) live in `packages/shared/src/wire.ts`, so the server and browser read one definition.
- Archivo variable font via `next/font/local`; `tabular-nums` on `body`.
- Icons only from the Phosphor icons in DESIGN.md's Icons table, wrapped in `ui/Icon.tsx` so nothing else can be imported (lint rule).
- Motion through CSS transitions keyed on cricket events, all disabled under `prefers-reduced-motion`.
- `lib/announcer.ts` owns the single `aria-live="polite"` region.

### 14.4 PWA and bonus features

- **Offline scorecard:** Serwist precaches the app shell and `/offline`; the latest `snapshot` and scorecard are written to IndexedDB on every over end; offline users see them with "Offline, as of 16.3 ov".
- **Wicket push:** toggle → `PushManager.subscribe` with `VAPID_PUBLIC_KEY` → `POST /api/push/subscribe`; the leader's `wicket-push` job sends one notification per wicket, fire-and-forget, with a 5 s timeout and a concurrency limit.
- **Voice Ask:** `SpeechRecognition` (`en-IN`) and `speechSynthesis`, feature-detected; the mic button is not rendered without support.

---

## 15. Configuration

All configuration comes from environment variables, parsed once by `config/env.ts` with zod. Invalid or missing required values stop the process at boot with a clear message.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `NODE_ENV` | yes | — | `production` in deploys |
| `PORT` | no | 3000 | |
| `PUBLIC_ORIGIN` | yes | — | CORS allowlist, push URLs |
| `DATABASE_URL` | yes | — | App role |
| `DATABASE_AI_RO_URL` | yes | — | Read-only role |
| `DATABASE_LEADER_URL` | yes | — | Direct (non-pooled) app-role URL for the leader's advisory-lock connection |
| `DATABASE_MIGRATE_URL` | release only | — | Schema owner; used only by `pnpm db:migrate` |
| `REDIS_URL` | yes in prod | — | Absent in dev → `InProcessBus` and in-memory limiter |
| `JWT_SECRET` | yes | — | ≥ 32 bytes, checked |
| `JWT_SECRET_PREVIOUS` | no | — | Old secret still accepted for verification during a rotation (AUTHENTICATION §14) |
| `JWT_TTL_SECONDS` | no | 86400 | Token lifetime |
| `ADMIN_EMAILS` | no | empty | Comma-separated |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | — | Both or neither; enables Sign in with Google (AUTHENTICATION §18) |
| `PASSWORD_BREACH_CHECK` | no | `true` | Relay for the breached-password warning (AUTHENTICATION §4.4) |
| `ANTHROPIC_API_KEY` | no | — | Claude; missing → every AI agent uses its template fallback |
| `AI_ENABLED`, `AI_MODEL_*`, `AI_BUDGET_*` | no | see AGENTS.md §11 | Per-agent model and daily call budgets |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | no | — | Missing → push disabled |
| `DEMO_FAN_EMAIL`, `DEMO_FAN_PASSWORD` | no | — | Demo account created by the seed |
| `BALL_INTERVAL_MS` | no | 2500 | 1000–3000 |
| `OVERS_PER_INNINGS` | no | 20 | |
| `INSTANCE_ID` | no | hostname | Leader lock value, logs |
| `LOG_LEVEL` | no | `info` | `debug` for local troubleshooting (DEBUGGING §3.1) |
| `TRUST_PROXY_HOPS` | no | 0 | Exact number of proxies in front of the app (1 on Railway, 1 behind the local nginx); Express `trust proxy`, so per-IP limits see the real client (§13.1) |
| `TEST_DATABASE_ADMIN_URL` | tests only | — | Superuser URL for database tests; each test file creates and drops its own database (TESTING §3.4). Never set in production |
| `TEST_REDIS_URL` | tests only | — | Real Redis for auth contract tests and the two-instance rate-limit test; without it they use an in-memory limiter |
| `HEALTH_TOKEN` | no | — | Access to `/api/health/details` for the uptime monitor |
| `APP_DB_PASSWORD`, `AI_RO_DB_PASSWORD` | production | — | Passwords the release step (`dist/db/roles.js`) gives `krikbuzz_app` and `krikbuzz_ai_ro`; unset locally, where `infra/postgres/init.sql` creates the roles |
| `RAILWAY_GIT_COMMIT_SHA` | no | — | Set by Railway on each deploy; its first 7 characters are `version` on `/api/health/details` (`dev` when unset) |
| `SIGNUP_RATE_LIMIT` | no | 30 | Signups per minute per IP, 1–1000 |
| `RETENTION_ENABLED` | no | `false` | Hourly pruning on the leader (DATABASE §9.3): old chat, and the balls and summaries of games older than the ball window |
| `RETENTION_BALL_HOURS` | no | 72 | Ball window, 24 h to 1 year |
| `RETENTION_CHAT_DAYS` | no | 30 | Chat window in days |

---

## 16. Observability and operations

- **Logs:** pino JSON with `instanceId`, `reqId`, `matchId`, `seq`. Redacted paths: `req.headers.authorization`, `*.password`, `*.token`, and the `token` query parameter on `/ws`.
- **Key metrics** (in-process, exposed on `/api/health/details`): connected sockets per instance, fan-out duration per ball (p50/p95/p99), last ball age, leader instance and epoch, replay counts and sizes, 4008 closes, LLM latency / failure rate / breaker state / budget left, chat 429 and 422 counts.
- **Health:** `/api/health` is a liveness check that never touches dependencies (exact body for graders). `/api/health/details` checks Postgres, Redis and leader state.
- **Uptime:** UptimeRobot checks `/api/health` and `/match/demo` every 5 min with email alerts (`/api/health/details` needs its token, so it is checked by hand); host restart policy `always`.
- **Runbook** (DEBUGGING.md §17, summarised in README): what to do when the ball age alert fires, how to force a leader handover (delete the lock key), how to rotate `JWT_SECRET`, how to disable LLM calls (unset keys, templates take over).

---

## 17. Testing strategy

| Layer | Tool | Lives in | Covers |
|---|---|---|---|
| Unit | Vitest | `packages/shared/test`, `apps/server/src/**/*.test.ts` | `applyBall` edge cases (wides, no-balls, byes, run out on wide, over rollover, all out mid-over, chase won mid-over), run-rate format, buckets and points (0, 5, 6, 10, 11, 24), verifier, local moderation filter, templates |
| Contract | Vitest + Supertest, real Postgres + Redis | `apps/server/test/contract` | Every route: status codes, exact keys, error envelope, `/health` body, 401 vs 403, signup ignores `role`, 409s, 422, 429 + `Retry-After` |
| Realtime | Vitest + `ws` client | `apps/server/test/realtime` | Strictly increasing seq; `since=N` → N+1 onward; disconnect 10 s and reconnect → continuous; replay before live; ball committed during replay delivered once; 2-instance identical sequences; `types=ball` |
| Concurrency | Vitest | `apps/server/test/concurrency` | 50 predictions across the lock instant (each accepted xor rejected, matches DB); duplicate predictions; 7 chats in 1 s → 5 × 201 + 2 × 429 across two instances; split-brain fencing |
| AI | `scripts/eval-ai.ts`, fixtures | `apps/server/test/ai` | 20-question grounding eval (0 unseen numbers), moderation fixtures incl. injection, commentary verifier pass rate |
| E2E | Playwright 390 × 844 + axe | `apps/web/e2e` | Signup → predict → chat → ask; offline scorecard; axe violations = 0 on every route |
| Load | `scripts/load-ws.ts` | — | 50 / 500 / 1,000 clients for 5 min on the live URL: p50/p95/p99, missed = 0, duplicates = 0 |
| Performance | Lighthouse CI | nightly | Mobile Performance ≥ 90, Accessibility 100 |

Tests use a deterministic clock and PRNG seed and run the simulator with `step` instead of timers, so realtime tests are fast and never flaky. The full testing and QA guide (harnesses, third-party fakes, failure injection, smoke suite, manual QA, CI gates) is TESTING.md.

---

## 18. Build, CI/CD and deployment

### 18.1 Build

- `packages/shared` builds first (tsup → ESM + types), then `apps/web` (`next build`; the custom server loads `.next` directly, so no standalone output), then `apps/server` (tsup bundle).
- `infra/Dockerfile` is multi-stage: install with `pnpm fetch` → build → copy only the built packages, the `.next` build and production deps into a `node:22-slim` image running as a non-root user. `next.config.mjs` is plain JS because production has no TypeScript.

### 18.2 CI (`.github/workflows/ci.yml`, every push)

`install → lint (incl. boundaries) → typecheck → unit → contract + realtime + concurrency (Postgres/Redis services) → build → gitleaks → pnpm audit`. The README badge points here.

Nightly (`nightly.yml`): Lighthouse CI, `eval-ask.ts`, Playwright + axe against the live URL, a short 50-client load test.

### 18.3 Deploy

- Push to `main` → host builds the Docker image → release step (create/update DB roles, migrations, seed) → rolling restart of 2 replicas (one at a time; graceful shutdown hands over the leader lock and clients reconnect with `since`).
- Postgres and Redis in the same region as the app (Singapore or Mumbai).
- The Railway project (services, region, build and deploy settings, variables) is declared in `.railway/railway.ts` and applied with `railway config apply`; it holds no secrets (SETUP §7).
- `docker-compose.yml` reproduces production locally: nginx (WS upgrade, `proxy_read_timeout 1h`), 2 app instances, Postgres, Redis.

### 18.4 Git workflow

Short-lived branches into `main`, Conventional Commits (`feat(ws): buffer live balls during replay`), small daily commits. `main` is always deployable; the live link must be green every evening.

---

## 19. Performance budgets

| Path | Budget | How it is met |
|---|---|---|
| Ball commit → last socket send, 50 clients | p99 < 300 ms | One transaction, publish after commit, stringify once, no awaits in fan-out |
| Same, 1,000 clients | p99 < 1 s | Same; two instances share the sockets |
| Reconnect replay of 100 balls | < 150 ms server time | Indexed range scan on `(match_id, seq)` PK, paged |
| Prediction insert | p95 < 30 ms | Single statement against the `match_state` row `FOR SHARE` (DATABASE §5.3) |
| Chat POST (LLM healthy) | p95 < 1.6 s | Local filter first, 1.5 s LLM timeout then async path |
| Ask | p95 < 4 s | Two small LLM calls, cached answers |
| Match page first load (4G, mid phone) | LCP < 2.5 s | Server shell, self-hosted font, no client libraries beyond React/Zustand on first load |

---

## 20. Failure modes

| Failure | Effect | Behaviour |
|---|---|---|
| LLM provider down | No AI lines | Fallback provider, then templates; feed unaffected; chat publishes after local filter and re-checks later |
| Redis down | No cross-instance fan-out, no shared limits | Leader election switches to the Postgres advisory lock (§3.3) so balls keep coming; hubs poll Postgres every 1 s (§7.3); limits fall back to per-instance in-memory windows; leaderboard reads Postgres; the epoch fence prevents double writes when Redis returns |
| Postgres down | Simulator cannot commit | Simulator pauses and retries with backoff (no balls without persistence, by principle 2); `/health/details` red; sockets stay open |
| Leader crash | Ball gap ≤ ~10 s | Another instance takes the lock and continues from `last_seq`; clients see a short pause, no gaps |
| Deploy | Sockets closed with 1001 | Clients reconnect with `since` to the other instance and replay |
| Slow client | Buffer grows | Closed with 4008, reconnects and replays |
| Push endpoint gone | 404/410 from push service | Subscription deleted |

---

## 21. Scaling to 100,000 fans

The current shape (2 instances, one Postgres, one Redis) is sized for 1,000 concurrent fans with headroom. The path beyond, in the order things break (PRD §16):

1. **Chat fan-out** (grows with fans²): shard chat into rooms of ~1,000, batch chat into one frame per 500 ms, slow mode when busy.
2. **Reconnect storms:** serve replay from a Redis ring buffer of the last 500 balls per match (`LPUSH`/`LTRIM`), Postgres only for older gaps; snapshot + tail when the gap is large.
3. **Sockets per process:** split into 5–10 stateless WebSocket gateway nodes behind an L4 load balancer; the simulator and AI workers move to a separate worker service.
4. **Prediction bursts** (~7k writes/s at over start): accept into Redis with `HSETNX` and lock checks there, flush to Postgres in batches.
5. **AI cost** (Ask and moderation scale with users): per-question caching, tighter limits, local-filter-first moderation.
6. **Pub/sub:** fine at this scale; move to Redis Streams or NATS only past hundreds of gateways.

Target shape: ingest worker → Postgres primary (+ read replica for replay/stats) → Redis → gateway fleet, with a CDN caching `/balls?since=` and `/matches` for 1 s. Commentary cost stays flat at any audience size because it is generated once per ball.

The code is already shaped for this: the hub depends only on the `Bus` interface and the balls service, and the simulator only on the writer and the bus, so splitting them into separate deployables is a composition-root change, not a rewrite.

---

## 22. Architecture decisions (ADR log)

| # | Decision | Alternatives | Why |
|---|---|---|---|
| 1 | Native `ws` on `/ws` | Socket.IO | Graders use plain WebSocket clients; Socket.IO's protocol fails their handshake |
| 2 | Single origin Node service | Vercel frontend + separate API | Vercel can't hold sockets or run the simulator; one origin removes CORS |
| 3 | PostgreSQL | MongoDB | Constraints give one-prediction-per-over and unique seq for free; SQL aggregates power grounded Ask tools |
| 4 | Persist-then-publish, subscribe-then-replay | Publish first, or replay then subscribe | Only ordering with no lost or duplicated balls |
| 5 | Fenced leader epoch in the ball transaction | Redis lock alone | A lock alone allows split-brain during a GC pause or partition |
| 6 | Prediction scoring inside the ball transaction | Separate job after the over | Exactly-once, atomic with the ball, no reconciliation |
| 7 | Redis as rebuildable projection | Redis as source of truth | Losing Redis never loses data |
| 8 | Shared pure scoring engine | Server-only scoring | Browser and server can never disagree; one place to test cricket rules |
| 9 | LLM behind tools + verifier + templates | Free-form generation over context dumps | Guarantees zero invented numbers |
| 10 | Read-only DB role for AI tools | App role | Prompt injection cannot reach writes or private tables |
| 11 | Modular monolith with enforced boundaries | Microservices now | One deployable is right for the deadline; boundaries keep the later split cheap |
