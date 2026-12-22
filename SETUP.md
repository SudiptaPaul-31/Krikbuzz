# Krikbuzz Live — Setup Guide

Everything needed to go from a fresh machine to a running local stack, a production deployment
with two instances, CI, secrets and monitoring. Follow the parts in order the first time; later,
jump to the part you need.

Sources of truth: [PLAN.md](PLAN.md) (when each step happens) · [ARCHITECTURE.md](ARCHITECTURE.md)
§3, §4, §15, §18 · [DATABASE.md](DATABASE.md) §8, §9 · [AGENTS.md](AGENTS.md) §11 ·
[DESIGN.md](DESIGN.md) (fonts and icons).

| Part | You'll end with | Time |
|---|---|---|
| [1. Machine](#1-machine-prerequisites) | Node, pnpm, Docker, Git, CLIs installed | 20 min |
| [2. Accounts](#2-accounts) | GitHub, host, Anthropic, uptime monitor | 15 min |
| [3. Repository scaffold](#3-repository-scaffold) | Monorepo with config files (PLAN task 0.1) | 30 min |
| [4. Local services](#4-local-services) | Postgres + Redis in Docker with the three roles | 10 min |
| [5. Environment variables](#5-environment-variables) | `.env` with generated secrets | 10 min |
| [6. Run locally](#6-run-locally) | App at `localhost:3000`, match bowling | 5 min |
| [7. Production](#7-production-deployment) | Public URL, 2 replicas, migrations on deploy | 45 min |
| [8. CI/CD](#8-cicd) | Tests on every push, nightly evals | 15 min |
| [9. Monitoring and spend](#9-monitoring-and-spend-limits) | Alerts and budget caps | 10 min |
| [10. Verify](#10-verification-checklist) | Day 1 gate passes | 5 min |

> Commands are for **macOS** (zsh). Linux works the same with your package manager in place of
> Homebrew. On Windows, use **WSL 2** (Ubuntu) and Docker Desktop's WSL integration; run every
> command inside WSL.

---

## 1. Machine prerequisites

### 1.1 Homebrew and Git

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

```bash
brew install git gh jq
```

```bash
git config --global user.name "Your Name" && git config --global user.email "you@example.com"
```

### 1.2 Node.js 22 (via fnm) and pnpm

```bash
brew install fnm && echo 'eval "$(fnm env --use-on-cd)"' >> ~/.zshrc && source ~/.zshrc
```

```bash
fnm install 22 && fnm default 22
```

```bash
corepack enable && corepack prepare pnpm@latest --activate
```

Check: `node -v` prints `v22.x`, `pnpm -v` prints `9.x` or newer (the repo pins pnpm 12.16.1 in `packageManager`).

If your default Node is newer (for example 26), keep it and let fnm switch to 22 inside the repo: `.nvmrc` says 22, and `fnm env --use-on-cd` picks it up when you `cd` in.

### 1.3 Docker Desktop

```bash
brew install --cask docker
```

Open Docker Desktop once and wait until it says it's running. Check: `docker compose version`.

### 1.4 Platform CLIs

| CLI | Install | Used for |
|---|---|---|
| GitHub CLI (`gh`) | installed above | Creating the repo, secrets |
| Railway CLI | `brew install railway` | Production deploys and logs |
| Anthropic CLI (`ant`) | `brew install anthropics/tap/ant` | Local Claude sign-in (no API key needed locally) |
| `psql` | `brew install libpq && brew link --force libpq` | Creating database roles in production |

### 1.5 Editor (recommended)

VS Code or Cursor with the ESLint, Prettier, Tailwind CSS IntelliSense and Docker extensions. Enable
"format on save".

---

## 2. Accounts

| Account | Why | Notes |
|---|---|---|
| **GitHub** | Public repo, Actions CI | The repo must be **created on or after 21 Dec 2026** (PRD §17) |
| **Railway** (or Fly.io) | Hosting app, Postgres and Redis | Use a paid plan that **never sleeps**; free tiers that idle stop the simulator |
| **Anthropic Console** | Claude API for the AI agents | Separate from a claude.ai account; add billing credit and a spend limit |
| **UptimeRobot** or **Better Stack** | Uptime alerts until 31 Jan | Free tier is enough (5-minute checks) |

Sign the CLIs in:

```bash
gh auth login
```

```bash
railway login
```

```bash
ant auth login
```

`ant auth login` opens a browser to sign in to the Anthropic Console and stores a local credential
the SDK picks up automatically, so local development needs no API key in `.env`. If you'd rather
use a key, create one in the Console and set `ANTHROPIC_API_KEY` in `.env` instead (§5).

> If you use Claude Code on this machine: when it warns that its own `/login` is expiring or has
> ended, run `/login` before continuing. Otherwise it can switch to this Console sign-in without
> asking, which sends the conversation to the Console organization and bills it there.

---

## 3. Repository scaffold

This is PLAN task 0.1–0.4. The docs already in the folder become the first commit.

### 3.1 Create the public repo

```bash
cd ~/Downloads/Krikbuzz && git init -b main
```

```bash
git add . && git commit -m "docs: add product, design, architecture, database, API, agents, plan and setup docs"
```

```bash
gh repo create Krikbuzz --public --source . --push
```

### 3.2 Workspace files

Create these at the repo root.

**`pnpm-workspace.yaml`**

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

**`.nvmrc`**

```
22
```

**`package.json`**

```json
{
  "name": "krikbuzz",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@12.16.1",
  "engines": { "node": ">=22 <23" },
  "scripts": {
    "dev": "pnpm --filter @krikbuzz/shared build && pnpm -r --parallel --filter ./apps/* dev",
    "build": "pnpm --filter @krikbuzz/shared build && pnpm --filter @krikbuzz/web build && pnpm --filter @krikbuzz/server build",
    "start": "pnpm --filter @krikbuzz/server start",
    "lint": "eslint .",
    "typecheck": "pnpm -r typecheck",
    "test": "pnpm -r test",
    "test:e2e": "pnpm --filter @krikbuzz/web test:e2e",
    "db:generate": "pnpm --filter @krikbuzz/server db:generate",
    "db:migrate": "pnpm --filter @krikbuzz/server db:migrate",
    "seed": "pnpm --filter @krikbuzz/server seed",
    "seed:game": "pnpm --filter @krikbuzz/server seed:game",
    "eval:ai": "tsx scripts/eval-ai.ts",
    "load:ws": "tsx scripts/load-ws.ts",
    "smoke": "tsx scripts/smoke.ts",
    "test:chaos": "pnpm --filter @krikbuzz/server test:chaos",
    "format": "prettier --write ."
  }
}
```

Set `packageManager` to the version `pnpm -v` printed.

**`tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2023"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "declaration": true,
    "sourceMap": true
  }
}
```

**`.gitignore`**

```gitignore
node_modules/
dist/
.next/
coverage/
playwright-report/
test-results/
reports/*.json
.env
.env.*
!.env.example
.DS_Store
*.log
```

**`.editorconfig`** and **`.prettierrc.json`**

```ini
root = true
[*]
indent_style = space
indent_size = 2
end_of_line = lf
insert_final_newline = true
charset = utf-8
```

```json
{ "singleQuote": true, "semi": true, "trailingComma": "all", "printWidth": 100 }
```

### 3.3 Root dev dependencies

```bash
pnpm add -Dw "typescript@<6.1" tsx prettier eslint @eslint/js typescript-eslint eslint-plugin-boundaries eslint-import-resolver-typescript eslint-config-prettier globals
```

- **TypeScript is pinned below 6.1** because `typescript-eslint` 8 supports `>=4.8.4 <6.1.0`. Raise the pin only when typescript-eslint supports the newer version.
- **pnpm 10+ blocks dependency build scripts** until approved. `esbuild` (used by `tsx`) and `bcrypt` (its install step picks the prebuilt native binary) are approved in `pnpm-workspace.yaml` under `allowBuilds`; approve new ones with `pnpm approve-builds <package>` after checking what the script does.

**`eslint.config.js`** (dependency rules from ARCHITECTURE §5.3) is in the repo root. It uses
`eslint-plugin-boundaries` 7 (`boundaries/dependencies` with `policies`) to keep the layers apart:
`web` never imports server code; `shared` imports nothing of ours; lower server layers (`config`,
`db`, `redis`) never import higher ones. It also uses `no-restricted-imports` to enforce that:

- only `apps/server/src/ai/llm.ts` imports `@anthropic-ai/sdk`;
- only `db/`, `repo.ts` files and the ball writer import `drizzle-orm`;
- routes never import a repository, and a module's service never imports another module's repository;
- `packages/shared` uses no Node APIs, and its `scoring/` never calls `Date.now()` or `Math.random()`.

Each rule was checked against throwaway files that break it before the scaffold was committed.

### 3.4 Shared package

`packages/shared` is already in the repo. What it is made of, for reference:

| File | Purpose |
|---|---|
| `package.json` | `@krikbuzz/shared`, ESM, one export (`dist/index.js` + `dist/index.d.ts`); scripts `build` (tsup), `dev`, `typecheck`, `test` |
| `tsup.config.ts` | Builds `src/index.ts` to ESM with type declarations and source maps |
| `vitest.config.ts` | Runs `test/**/*.test.ts` |
| `tsconfig.json` | Extends the base config; typechecks `src` and `test` |
| `src/schemas/common.ts` | Ids, `seq`, `QueryInt`, cricket enums, error codes with HTTP status, error envelope |
| `src/constants.ts` | Text, size, page and rate limits; bucket ranges; WebSocket close codes |

Dependencies: `zod` 4; dev: `tsup`, `vitest`. To recreate from scratch:

```bash
pnpm --filter @krikbuzz/shared add zod && pnpm --filter @krikbuzz/shared add -D tsup vitest
```

Apps depend on it with `"@krikbuzz/shared": "workspace:*"` and import from `@krikbuzz/shared`.
Build it once (`pnpm --filter @krikbuzz/shared build`) before typechecking an app that imports it;
`pnpm dev` and `pnpm build` do this first.

### 3.5 Server app

`apps/server` is in the repo. Each later task adds its dependencies with the task that needs them
(`pnpm --filter @krikbuzz/server add …`), so the package never carries unused code. What is there
now:

| Piece | Files |
|---|---|
| Scripts | `dev` (`tsx watch`, reads the repo-root `.env` if present), `build` (tsup bundle to `dist/main.js`), `start`, `typecheck`, `test` |
| Config | `src/config/env.ts`: every variable from §5 parsed with zod; invalid or missing values stop the process with a list of variable names (never values) |
| Logs | `src/observability/logger.ts`: pino JSON with `instanceId`, redaction of auth headers, passwords and tokens |
| HTTP | `src/http/app.ts` (helmet, request ids, 10 KB JSON limit, 415, error envelope), `errors.ts` (`AppError`), `validate.ts` |
| Routes | `src/modules/health/routes.ts`: `GET /api/health` → exactly `{"status":"ok"}` |
| Process | `src/server.ts` (one `http.Server`: `/api/*` → Express, the rest → web handler), `src/main.ts` (composition root, graceful `SIGTERM`) |

Dependencies so far: `express` 5, `helmet`, `pino`, `pino-http`, `zod`, `@krikbuzz/shared`; dev:
`tsup`, `tsx`, `vitest`, `supertest`, `@types/node` 22, `@types/express`, `@types/supertest`.
Still to come, each with its task: `pg`, `drizzle-orm`, `drizzle-kit` (database), `ioredis`,
`ws`, `jsonwebtoken`, `bcrypt`, `uuidv7`, `p-queue`, `web-push`, `@anthropic-ai/sdk`, and `next`,
`react`, `react-dom` (the server hands page requests to Next's handler, ARCHITECTURE §3.1).

Root `pnpm typecheck` and `pnpm test` build `packages/shared` first, because apps import its
built output.

`apps/server/drizzle.config.ts`:

```ts
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_MIGRATE_URL ?? process.env.DATABASE_URL! },
  strict: true,
});
```

### 3.6 Web app

`apps/web` is in the repo (Next.js 15 App Router, React 19, Tailwind CSS 4). It has no dev server
of its own: `apps/server` hosts it on the same port through Next's request handler
(ARCHITECTURE §3.1), so `pnpm dev` starts one process that serves `/api/*` and every page.

| Piece | Files |
|---|---|
| Scripts | `build` (`next build`), `typecheck`, `dev:standalone` (`next dev -p 3001`, UI-only work without the API) |
| Config | `next.config.mjs` (plain JS so production needs no TypeScript; `transpilePackages: ['@krikbuzz/shared']`, lint left to the repo root), `postcss.config.mjs`, `tsconfig.json`, `global.d.ts` (CSS imports for TypeScript 6) |
| Tokens | `styles/tokens.css`: every DESIGN.md colour per theme, the only file with hex values. `styles/globals.css`: maps them into Tailwind (`bg-canvas`, `text-ink`, `rounded-card` …), removes Tailwind's default palette, defines the `type-score` … `type-label` utilities |
| Font | Archivo variable (weight and width axes) from `@fontsource-variable/archivo`, self-hosted through `next/font/local` in `app/layout.tsx`; no request to Google |
| Icons | `components/ui/Icon.tsx`: the 8 DESIGN.md icons, imported one by one from `@phosphor-icons/react/dist/ssr/*`. ESLint rejects icon imports anywhere else |
| Pages | Placeholders: `/`, `/match/[id]`, `/login`, `/signup`, `/admin`, `/offline`, plus `not-found` |

Theme: night by default, day when the OS prefers light, unless `<html data-theme="night|day">`
pins one (the header menu sets it in a later task).

Two things that are easy to break:

- `globals.css` starts with `@import 'tailwindcss' source('..')`. Tailwind looks for class names
  from the process's working folder, which is `apps/server` under the custom server; without
  `source('..')` no layout utilities are generated.
- The server's `dev` script runs `tsx watch --exclude '../web/**'`. Next's compiled chunks load
  into the server process, so without the exclude every page compile restarts the server.

Still to come, each with its task: `zustand`, `@serwist/next` + `serwist` (offline), `@playwright/test`
+ `@axe-core/playwright` (E2E), `vitest` (web unit tests).

### 3.7 Install and check

```bash
pnpm install && pnpm lint && pnpm typecheck
```

```bash
git add . && git commit -m "chore: scaffold pnpm monorepo with strict TypeScript and lint boundaries" && git push
```

---

## 4. Local services

### 4.1 Database role script

`infra/postgres/init.sql` runs once when the local Postgres volume is first created. It creates the
three roles from DATABASE §8.1. Production roles are created by hand in §7.3.

```sql
CREATE ROLE krikbuzz_migrate LOGIN PASSWORD 'migrate_local' CREATEROLE;
CREATE ROLE krikbuzz_app     LOGIN PASSWORD 'app_local';
CREATE ROLE krikbuzz_ai_ro   LOGIN PASSWORD 'ai_ro_local';

CREATE DATABASE krikbuzz OWNER krikbuzz_migrate;
\connect krikbuzz
ALTER SCHEMA public OWNER TO krikbuzz_migrate;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

ALTER ROLE krikbuzz_app   SET statement_timeout = '5s';
ALTER ROLE krikbuzz_app   SET lock_timeout = '2s';
ALTER ROLE krikbuzz_app   SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE krikbuzz_ai_ro SET statement_timeout = '2s';
ALTER ROLE krikbuzz_ai_ro SET default_transaction_read_only = on;
```

Table-level grants run inside the migrations (DATABASE §4, §8.1), so they stay in step with the schema.
These local passwords are for Docker only; never reuse them anywhere else.

### 4.2 `docker-compose.yml`

```yaml
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_PASSWORD: postgres_local
    command: ["postgres", "-c", "shared_preload_libraries=pg_stat_statements"]
    ports: ["5432:5432"]
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./infra/postgres/init.sql:/docker-entrypoint-initdb.d/init.sql:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 2s
      retries: 30

  redis:
    image: redis:7
    ports: ["6379:6379"]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 2s
      retries: 30

  app1: &app
    build: { context: ., dockerfile: infra/Dockerfile }
    env_file: .env
    environment:
      INSTANCE_ID: app-1
      DATABASE_URL: postgres://krikbuzz_app:app_local@postgres:5432/krikbuzz
      DATABASE_AI_RO_URL: postgres://krikbuzz_ai_ro:ai_ro_local@postgres:5432/krikbuzz
      DATABASE_LEADER_URL: postgres://krikbuzz_app:app_local@postgres:5432/krikbuzz
      REDIS_URL: redis://redis:6379
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }
    profiles: ["prod-like"]

  app2:
    <<: *app
    environment:
      INSTANCE_ID: app-2
      DATABASE_URL: postgres://krikbuzz_app:app_local@postgres:5432/krikbuzz
      DATABASE_AI_RO_URL: postgres://krikbuzz_ai_ro:ai_ro_local@postgres:5432/krikbuzz
      DATABASE_LEADER_URL: postgres://krikbuzz_app:app_local@postgres:5432/krikbuzz
      REDIS_URL: redis://redis:6379

  nginx:
    image: nginx:1.27
    ports: ["8080:80"]
    volumes: ["./infra/nginx.conf:/etc/nginx/conf.d/default.conf:ro"]
    depends_on: [app1, app2]
    profiles: ["prod-like"]

volumes:
  pgdata:
```

### 4.3 `infra/nginx.conf` (two instances, WebSocket upgrade)

```nginx
upstream krikbuzz {
  server app1:3000;
  server app2:3000;
}

map $http_upgrade $connection_upgrade {
  default upgrade;
  ''      close;
}

server {
  listen 80;
  location / {
    proxy_pass http://krikbuzz;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 1h;
    proxy_send_timeout 1h;
  }
}
```

### 4.4 Start the services

```bash
docker compose up -d postgres redis
```

```bash
docker compose ps
```

Both should show `healthy`. To start from a clean database later:

```bash
docker compose down -v && docker compose up -d postgres redis
```

`down -v` deletes the local database volume; only use it for local data you don't need.

The repo's `docker-compose.yml` currently has only `postgres` and `redis`; the `prod-like` services
in §4.2 (`app1`, `app2`, `nginx`) are added with the Dockerfile.

**Port 5432 already taken?** A Postgres installed with Homebrew (`brew services list`) usually
listens there. Either stop it while you work (`brew services stop postgresql@18`), or change the
mapping to `"5433:5432"` and use port 5433 in your `.env` URLs.

### 4.5 Without Docker (Homebrew Postgres 16 and Redis)

Any Postgres 16 works. With `brew install postgresql@16`, run a private server for this project on
its own port, so it never touches another Postgres you have:

```bash
LC_ALL=en_US.UTF-8 /opt/homebrew/opt/postgresql@16/bin/initdb -D .pgdata -U postgres --auth=trust
```

```bash
LC_ALL=en_US.UTF-8 /opt/homebrew/opt/postgresql@16/bin/pg_ctl -D .pgdata -o "-p 54329 -c shared_preload_libraries=pg_stat_statements" -l .pgdata/log.txt start
```

```bash
/opt/homebrew/opt/postgresql@16/bin/psql -h 127.0.0.1 -p 54329 -U postgres -f infra/postgres/init.sql
```

Then use port 54329 in the `.env` URLs. `LC_ALL` matters: without a valid locale, Postgres 16 on
recent macOS refuses to start ("postmaster became multithreaded during startup"). `.pgdata/` is
git-ignored.

Redis (rate limits from the auth task on; without `REDIS_URL` in development the limits are kept in
memory per instance, which works but isn't shared):

```bash
brew install redis
```

```bash
redis-server --port 63799 --bind 127.0.0.1 --save "" --appendonly no --daemonize yes
```

Then set `REDIS_URL=redis://127.0.0.1:63799`. Stop it with `redis-cli -p 63799 shutdown nosave`.

---

## 5. Environment variables

### 5.1 `.env.example` (committed)

```dotenv
# ---- Runtime ----
NODE_ENV=development
PORT=3000
PUBLIC_ORIGIN=http://localhost:3000
INSTANCE_ID=local
LOG_LEVEL=info
# Proxies in front of the app (0 locally, 1 behind Railway's edge or nginx); real client IPs for rate limits
TRUST_PROXY_HOPS=0

# ---- PostgreSQL (DATABASE.md §8) ----
DATABASE_URL=postgres://krikbuzz_app:app_local@localhost:5432/krikbuzz
DATABASE_AI_RO_URL=postgres://krikbuzz_ai_ro:ai_ro_local@localhost:5432/krikbuzz
DATABASE_LEADER_URL=postgres://krikbuzz_app:app_local@localhost:5432/krikbuzz
DATABASE_MIGRATE_URL=postgres://krikbuzz_migrate:migrate_local@localhost:5432/krikbuzz

# ---- Redis ----
REDIS_URL=redis://localhost:6379

# ---- Auth (ARCHITECTURE.md §13) ----
JWT_SECRET=
JWT_SECRET_PREVIOUS=
JWT_TTL_SECONDS=86400
ADMIN_EMAILS=
SIGNUP_RATE_LIMIT=30
DEMO_FAN_EMAIL=fan@krikbuzz.demo
DEMO_FAN_PASSWORD=

# ---- Simulator ----
BALL_INTERVAL_MS=2500
OVERS_PER_INNINGS=20

# ---- Claude (AGENTS.md §11) ----
# Local: leave empty and run `ant auth login`. Production: set from the host's secret store.
ANTHROPIC_API_KEY=
AI_ENABLED=true
AI_MODEL_COMMENTATOR=claude-opus-5-5
AI_MODEL_MODERATOR=claude-opus-5-5
AI_MODEL_ASK=claude-opus-5-5
AI_MODEL_SUMMARY=claude-opus-5-5
AI_BUDGET_COMMENTATOR=3000
AI_BUDGET_MODERATOR=5000
AI_BUDGET_ASK=2000
AI_BUDGET_SUMMARY=400

# ---- Push (optional) ----
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:you@example.com

# ---- Operations ----
HEALTH_TOKEN=
WS_MAX_PER_IP=2000
```

### 5.2 Create your `.env`

```bash
cp .env.example .env
```

Generate the secrets and paste each into `.env`:

| Variable | Generate with |
|---|---|
| `JWT_SECRET` | `openssl rand -base64 48` |
| `HEALTH_TOKEN` | `openssl rand -hex 24` |
| `DEMO_FAN_PASSWORD` | `openssl rand -base64 18` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | `npx web-push generate-vapid-keys` |

Put your own email in `ADMIN_EMAILS` to get the admin role when you sign up.

### 5.3 Rules for secrets

- `.env` is git-ignored; never commit it, paste it into chat, or put it in a screenshot.
- Every new variable goes into `.env.example` (with an empty or safe value), ARCHITECTURE §15 and, for AI settings, AGENTS §11 in the same commit.
- Production values live only in the host's secret store (§7) and GitHub Actions secrets (§8).

---

## 6. Run locally

```bash
pnpm db:migrate && pnpm seed
```

Both run as `DATABASE_MIGRATE_URL` (the schema owner) and are safe to repeat: migrations already
applied are skipped, and the seed never resets a match in progress or an existing account. The
seed creates the demo fan only when `DEMO_FAN_EMAIL` and `DEMO_FAN_PASSWORD` are set, and promotes
`ADMIN_EMAILS` accounts that exist.

```bash
pnpm dev
```

Then check:

| Check | Expected |
|---|---|
| `curl -s localhost:3000/api/health` | `{"status":"ok"}` exactly |
| Open <http://localhost:3000> | Match list with the `demo` match |
| `npx wscat -c "ws://localhost:3000/ws?matchId=demo&since=0"` | A `ball` message every 2.5 s |
| Sign up with the email in `ADMIN_EMAILS` | `/admin` opens; a fan account gets 403 there |

**Production-like run** (2 instances behind nginx on port 8080):

```bash
docker compose --profile prod-like up --build
```

### Everyday commands

| Task | Command |
|---|---|
| All tests | `pnpm test` |
| One package's tests in watch mode | `pnpm --filter @krikbuzz/shared exec vitest` |
| E2E + accessibility | `pnpm test:e2e` (first time: `pnpm --filter @krikbuzz/web exec playwright install --with-deps chromium`) |
| New migration after editing `schema.ts` | `pnpm db:generate`, review the SQL, then `pnpm db:migrate` |
| Load test (local) | `pnpm load:ws -- --url ws://localhost:3000/ws --clients 50 --minutes 1` |
| AI evals (spends API credit) | `pnpm eval:ai` |
| Format | `pnpm format` |

---

## 7. Production deployment

Railway is the default host (ARCHITECTURE §3.2). The same steps map onto Fly.io (notes in §7.8).

### 7.1 Create the project and data services

Production is described in [`.railway/railway.ts`](.railway/railway.ts) (Railway
Infrastructure as Code, using the `railway` dev dependency). It declares Postgres, Redis and the
app, all in Singapore (`asia-southeast1-eqsg3a`). Railway reads the file only when you run
`railway config plan` / `apply`, never during a deploy, and it holds no secrets.

```bash
railway login
```

```bash
railway init --name krikbuzz
```

```bash
railway config plan
```

```bash
railway config apply
```

The first apply creates the databases in Railway's default region and the second moves them to
Singapore (a "destructive" move, harmless while they are empty: `railway config apply --yes
--confirm-destructive`). Use the **Hobby** plan or above: the Free plan sleeps idle services, which
would stop the match. Hobby allows up to 5 GB of storage (≥ 2 GB needed, DATABASE §10.1).

`railway.json` is not used: Railway calls Config as Code deprecated, new services cannot opt into
it, and it stops working on 1 Jan 2027, before the app must stay up.

### 7.2 Dockerfile

[`infra/Dockerfile`](infra/Dockerfile) builds the image from the repo root
(`docker build -f infra/Dockerfile .`):

1. **deps:** `node:22-slim`, pnpm 12.16.1 installed with npm (not corepack, so nothing is
   downloaded at start-up), `pnpm install --frozen-lockfile` from the manifests only, so a source
   change reuses the cached dependency layer.
2. **build:** `pnpm build` (shared → web → server), then `pnpm install --prod --offline` to drop dev
   dependencies, and removes sources, tests and `.next/cache`.
3. **runtime:** a fresh `node:22-slim` with only `node_modules`, the built packages and the web
   build, running as the non-root `node` user: `node --enable-source-maps apps/server/dist/main.js`.

The server bundle's entry points (`apps/server/tsup.config.ts`) are `main.js` (the app),
`release.js` (the release step: roles, migrations, seed), and the single steps `db/roles.js`,
`db/migrate.js` (with the SQL files copied next to it) and `seed-cli.js`. All run with plain `node`,
because the image has no `tsx`. `.dockerignore` keeps `.env*`, `.git`,
`node_modules` and build output out of the build context.

Test it locally before a deploy (Docker Desktop, or Colima: `brew install colima docker
docker-buildx && colima start`):

```bash
docker build -f infra/Dockerfile -t krikbuzz:local .
```

### 7.3 Database roles in production

Postgres stays private (no public TCP proxy). The release step creates the two login roles instead:
`apps/server/src/db/roles.ts` (built to `dist/db/roles.js`) runs first, as Railway's admin user
(which owns the schema, standing in for `krikbuzz_migrate`). It creates `krikbuzz_app` and
`krikbuzz_ai_ro` when missing, sets their passwords from `APP_DB_PASSWORD` and `AI_RO_DB_PASSWORD`,
and applies the role settings from DATABASE §8.1 (statement timeouts, read-only for the AI role).
It is idempotent, so changing a password variable and redeploying rotates it. With neither
variable set (local Docker, where `infra/postgres/init.sql` made the roles) it does nothing.

Set the two passwords once, from stdin so they never appear in shell history:

```bash
openssl rand -hex 24 | tr -d '\n' | railway variable set APP_DB_PASSWORD --stdin --service app --skip-deploys
```

```bash
openssl rand -hex 24 | tr -d '\n' | railway variable set AI_RO_DB_PASSWORD --stdin --service app --skip-deploys
```

### 7.4 App service

The `app` service in `.railway/railway.ts` builds `infra/Dockerfile` from `SudiptaPaul-31/Krikbuzz`
(`main`) and sets:

| Setting | Value |
|---|---|
| Pre-deploy (release) | `node apps/server/dist/release.js`: database roles, then migrations, then seed, in one process |
| Start | `node --enable-source-maps apps/server/dist/main.js` |
| Healthcheck | `/api/health`, 120 s timeout |
| Restart policy | Always |
| Replicas | 1 in Singapore (2 from PLAN task 4.5) |
| Draining | 15 s (the server's shutdown grace is 10 s) |
| Watch paths | `apps/**`, `packages/**`, `infra/Dockerfile`, root manifests: docs-only commits don't redeploy |

The pre-deploy command runs in its own container from the new image, with the service's variables
and the private network, before new instances start. If it fails, the deploy stops and the old
version keeps serving. Railway runs it **without a shell**, so `a && b` does not chain: that is why
the three steps live in one entry point.

### 7.5 Production variables

Declared in `.railway/railway.ts`; Railway generates secrets on the first apply, and `preserve()`
keeps values set with `railway variable set`. Nothing secret is in git.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `PUBLIC_ORIGIN` | `https://${{RAILWAY_PUBLIC_DOMAIN}}` |
| `TRUST_PROXY_HOPS` | `1` (Railway's edge proxy; real client IPs for rate limits) |
| `APP_DB_PASSWORD`, `AI_RO_DB_PASSWORD` | Set once from stdin (§7.3), kept with `preserve()` |
| `DATABASE_URL`, `DATABASE_LEADER_URL` | `krikbuzz_app` on `${{postgres.PGHOST}}` (private network; Railway Postgres has no pooler, so both are direct) |
| `DATABASE_AI_RO_URL` | `krikbuzz_ai_ro`, same host |
| `DATABASE_MIGRATE_URL` | `${{postgres.DATABASE_URL}}` (admin; only the release step uses it) |
| `REDIS_URL` | `${{redis.REDIS_URL}}?family=0` (lets ioredis resolve the private network's IPv6 address) |
| `JWT_SECRET` | Generated, sealed (`${{secret(64)}}`) |
| `HEALTH_TOKEN` | Generated (`${{secret(40)}}`); read it with `railway variable list --service app` for the uptime monitor |
| `DEMO_FAN_EMAIL`, `DEMO_FAN_PASSWORD` | `fan@krikbuzz.demo`, generated; published in the README for graders |
| `ADMIN_EMAILS` | Your email, set with `railway variable set` (kept out of the public repo) |
| `AI_ENABLED` | `false` until the Claude gateway (PLAN 3.1) adds `ANTHROPIC_API_KEY` |
| `RAILWAY_GIT_COMMIT_SHA` | Set by Railway; shown as `version` on `/api/health/details` |

### 7.6 Domain and TLS

```bash
railway domain --service app --port 3000
```

That generates a `*.up.railway.app` domain with TLS; `railway domain update <domain> --service app
--domain krikbuzz` renamed it to **https://krikbuzz.up.railway.app**, which is declared in
`.railway/railway.ts` so an apply never removes it. `PUBLIC_ORIGIN` is spelled out as this domain in
the same file: `${{RAILWAY_PUBLIC_DOMAIN}}` resolves to the generated domain, and browsers on the
renamed one then get their WebSocket refused by the Origin check (HTTP 403). This
one URL is the submitted live link: pages, `/api/*` and `wss://…/ws` all come from it.

### 7.7 Deploy and verify

```bash
git push
```

Railway waits for the commit's CI checks to pass (the deploy trigger has `checkSuites` on), then
builds the image, runs the release step (roles, migrations, seed), and starts the service once
`/api/health` answers. A red CI run never deploys. Commits outside the watch paths show as skipped.
Railway's GitHub app is installed with access to this repository only. Check:

```bash
curl -s https://krikbuzz.up.railway.app/api/health
```

```bash
npx wscat -c "wss://krikbuzz.up.railway.app/ws?matchId=demo&since=0"
```

```bash
railway logs
```

### 7.8 Fly.io instead (optional)

`fly launch --no-deploy` in the repo (region `sin` or `bom`), point `dockerfile` at
`infra/Dockerfile`, set `[deploy] release_command = "pnpm db:migrate && pnpm seed"`,
`min_machines_running = 2`, `auto_stop_machines = "off"`, and `[[services]]` on port 3000 with
`/api/health` checks. Add secrets with `fly secrets set KEY=value`. Use managed Postgres and Redis
(Upstash) in the same region.

---

## 8. CI/CD

### 8.1 GitHub Actions secrets

```bash
gh secret set ANTHROPIC_API_KEY
```

```bash
gh secret set LIVE_URL --body "https://<your-domain>"
```

```bash
gh secret set HEALTH_TOKEN
```

`ANTHROPIC_API_KEY` here should be a separate Console key for CI so it can be revoked on its own.

### 8.2 `.github/workflows/ci.yml` (every push and PR)

The workflow is committed at [`.github/workflows/ci.yml`](.github/workflows/ci.yml); read it there
rather than a copy here. One job, `test`, on `ubuntu-latest` with `postgres:16` and `redis:7`
service containers:

install (`--frozen-lockfile`) → format check → lint → typecheck → `infra/postgres/init.sql` →
migrate + seed, twice (both must be idempotent) → `pnpm test` → `pnpm build` → no `JWT_SECRET`
value or `sk-ant-` key in the build output → gitleaks → `pnpm audit --audit-level high`.

What to know:

- **Nothing is skipped in CI.** The workflow sets `TEST_DATABASE_ADMIN_URL` and `TEST_REDIS_URL`; with `CI=true` the database and Redis suites throw instead of skipping if either is missing (`apps/server/test/db/harness.ts`).
- **Action versions:** `actions/checkout@v7`, `actions/setup-node@v7` (Node from `.nvmrc`), `pnpm/action-setup@v6` (pnpm 12 needs ≥ 6.1; the version comes from `packageManager`), `gitleaks/gitleaks-action@v3`. The older majors ran on Node 20, which GitHub removed from its runners in September 2026.
- **gitleaks** uses [`.gitleaks.toml`](.gitleaks.toml): the default rules plus one allowlist for empty placeholders like `ANTHROPIC_API_KEY=` (the generic rule otherwise reads the next line's `NAME=` as a secret). The version is pinned to the one that config was tested with. Run it locally with `gitleaks git --config .gitleaks.toml .` (`brew install gitleaks`).
- **Audit:** Next 15 pins PostCSS 8.4.31, which has two high-severity advisories; `pnpm-workspace.yaml` overrides only Next's copy to `^8.5.35`. Remove the override when Next ships a patched PostCSS.
- **Lint the workflow** locally with `actionlint` (`brew install actionlint`).
- CI runs with `AI_ENABLED=false`, so no step calls Claude or spends API credit.

### 8.3 `.github/workflows/nightly.yml`

```yaml
name: Nightly
on:
  schedule: [{ cron: "30 21 * * *" }]   # 03:00 IST
  workflow_dispatch:

jobs:
  live-checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with: { node-version-file: .nvmrc, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm load:ws -- --url "${{ secrets.LIVE_URL }}" --clients 50 --minutes 2
      - run: pnpm eval:ai
        env: { ANTHROPIC_API_KEY: "${{ secrets.ANTHROPIC_API_KEY }}" }
      - run: pnpm --filter @krikbuzz/web exec playwright install --with-deps chromium
      - run: pnpm test:e2e
        env: { BASE_URL: "${{ secrets.LIVE_URL }}" }
```

The nightly AI eval spends API credit every night; remove the schedule after 31 Jan, or run it
manually (`workflow_dispatch`) if you want to keep cost down.

### 8.4 Branch protection

```bash
gh api -X PUT "repos/{owner}/{repo}/branches/main/protection" --input - <<'EOF'
{
  "required_status_checks": { "strict": true, "contexts": ["test"] },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null
}
EOF
```

This requires the `test` job to pass before merging into `main`. Skip it if you commit straight to
`main` during the build week.

---

## 9. Monitoring and spend limits

| What | Where | Setting |
|---|---|---|
| Liveness | UptimeRobot / Better Stack | HTTP check on `https://<domain>/api/health` every 5 min, keyword `"status":"ok"`, email alert |
| Match health | Same | HTTP check on `/api/health/details` with header `X-Health-Token: <HEALTH_TOKEN>`, alert on non-200 |
| Host spend | Railway → Usage | Usage limit sized for ~6 weeks of 2 replicas + Postgres + Redis |
| Claude spend | Anthropic Console → Limits | Monthly spend limit matching the AI budgets (AGENTS §10) |
| Logs | `railway logs` | Structured pino JSON; filter by `"msg":"llm_call"` or `reqId` |

---

## 10. Verification checklist

Matches PLAN Day 1 gate and grows as features land.

- [ ] `node -v` → 22.x (inside the repo), `pnpm -v` → 9.x+, `docker compose ps` → postgres and redis healthy
- [ ] `pnpm lint && pnpm typecheck && pnpm test` pass locally
- [ ] `localhost:3000/api/health` and the live URL both return exactly `{"status":"ok"}`
- [ ] Signup with a new email → 201; the same email again → 409; a fan calling `/api/matches/demo/simulate` → 403
- [ ] CI badge green on `main`
- [ ] Live URL, demo fan login and Progress updated in README
- [ ] Uptime monitor shows the site up; spend limits set

---

## 11. Troubleshooting

| Problem | Cause | Fix |
|---|---|---|
| `ECONNREFUSED 127.0.0.1:5432` | Docker not running or services stopped | Start Docker Desktop, then `docker compose up -d postgres redis` |
| `role "krikbuzz_app" does not exist` | Volume created before `init.sql` existed | `docker compose down -v` then up again (deletes local data) |
| `permission denied for table …` as `krikbuzz_app` | Migrations not run, or grants missing | `pnpm db:migrate`; check the grants migration |
| `Invalid environment` at startup | Missing or malformed variable | The error names it; compare with `.env.example` |
| WebSocket works locally but not in production | Proxy not upgrading connections | On nginx, use §4.3; on Railway/Fly upgrades work by default, so check the URL uses `wss://` and `/ws` |
| Ball delivery stops after a deploy | Leader lock held by an old instance | Waits ≤ 10 s by design; if longer, check `/api/health/details` `leader` and the logs |
| Every AI line is a template | No Claude credential, `AI_ENABLED=false`, breaker open or budget spent | Locally run `ant auth login` or set `ANTHROPIC_API_KEY`; check `/api/health/details` `llm` |
| Claude 401 locally after it worked | `ant` sign-in expired | `ant auth login` again |
| `credit balance is too low` | Console organization has no credit | Add credit under Billing in the Anthropic Console |
| Pre-deploy migration fails on Railway | `DATABASE_MIGRATE_URL` missing or pooled | Set it to the direct admin URL |
| `pnpm: command not found` | Corepack not enabled in this shell | `corepack enable` |

More symptoms, diagnostic queries and incident runbooks: [DEBUGGING.md](DEBUGGING.md).
