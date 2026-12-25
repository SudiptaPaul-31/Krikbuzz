# Krikbuzz Live

[![CI](https://github.com/SudiptaPaul-31/Krikbuzz/actions/workflows/ci.yml/badge.svg)](https://github.com/SudiptaPaul-31/Krikbuzz/actions/workflows/ci.yml)

**A mobile-first live cricket match centre.** One simulated match is always being played. Every
ball reaches every fan in under a second, fans who lose their connection get every missed ball
back in order, and fans can predict the next over, chat with each other and ask questions that an
AI answers only from the match's real data.

> **Project status: feature-complete and live at <https://krikbuzz.up.railway.app>** (Railway, Singapore).
> Every required feature and all three bonus features work on the live site; every push runs CI
> against real Postgres and Redis. Claude is built in but switched off live for lack of an API
> budget, so commentary, summaries, moderation and Ask run on their checked non-AI fallbacks
> ([AI features](#ai-features-and-how-they-stay-honest)). Results are in [Testing and results](#testing-and-results).

| | |
|---|---|
| Live app | <https://krikbuzz.up.railway.app> |
| Demo fan login | `fan@krikbuzz.demo` / `ku33h5a9u31onbgb` (fan role; admin on request) |
| Deadline | Sun 27 Dec 2026, 11:59 PM IST (target: submit by 8 PM) |
| Stays live until | 31 Jan 2027 |

---

## Contents

1. [What it does](#what-it-does)
2. [Screenshots](#screenshots)
3. [How it works, in plain words](#how-it-works-in-plain-words)
4. [Progress](#progress)
5. [Tech stack](#tech-stack)
6. [Getting started](#getting-started)
7. [Configuration](#configuration)
8. [Using the app](#using-the-app)
9. [API in five minutes](#api-in-five-minutes)
10. [Design decisions](#design-decisions)
11. [AI features and how they stay honest](#ai-features-and-how-they-stay-honest)
12. [AI usage log](#ai-usage-log)
13. [Testing and results](#testing-and-results)
14. [Deployment](#deployment)
15. [Scaling to 100,000 fans](#scaling-to-100000-fans)
16. [Project structure](#project-structure)
17. [Documentation map](#documentation-map)
18. [Glossary](#glossary)
19. [Keeping this README current](#keeping-this-readme-current)
20. [Known limits](#known-limits)
21. [Changelog](#changelog)

---

## What it does

| Feature | What a fan sees |
|---|---|
| **Live feed** | A new ball every 2.5 seconds with the score, the over, the batter and bowler, and a one-line commentary |
| **Gap-free reconnect** | Lose signal in a tunnel, come back, and every missed ball appears in order: no gaps, no duplicates |
| **Scorecard** | Batting and bowling tables for both innings, also available offline |
| **Key stats and graphs** | Partnership, the last five overs and the projected score or chase above the feed; runs-per-over bars and a worm chart for each innings; results of the last five games, each opening its full scorecard |
| **Over predictions** | Guess how many runs the next over will bring (`0–5`, `6–10`, `11+`); 10 points for the right range, 3 for the one next to it |
| **Leaderboard** | Live ranking of everyone's prediction points |
| **Fan forecast** | Back a team to win the game during the first innings and see the real split of fans' votes |
| **Fan chat** | Real-time chat with a limit of 5 messages per 10 seconds and AI moderation that blocks abuse |
| **Ask the match** | Type "Who's the top scorer?" and get an answer built only from this match's data |
| **Innings summary** | An AI-written summary with three highlights when each innings ends |
| **Bonus** | Wicket push notifications, an offline scorecard (PWA), and asking questions by voice |

The match is simulated and the players are fictional. When a game ends, the next one starts right
away, so there is always something live.

---

## Screenshots

From the live site on a 390 × 844 phone screen, 24 Dec 2026.

<p>
  <img src="docs/screenshots/wicket.gif" width="260" alt="A wicket on the live feed: a large W pops up on the score card and the feed row turns red">
  <img src="docs/screenshots/live.png" width="260" alt="Live tab in the day theme: score card, over strip and ball-by-ball feed">
  <img src="docs/screenshots/live-night.png" width="260" alt="Live tab in the night theme">
</p>
<p>
  <img src="docs/screenshots/predict.png" width="260" alt="Predict tab: three joined ranges for the next over and the leaderboard">
  <img src="docs/screenshots/scorecard.png" width="260" alt="Scorecard tab: batting and bowling tables">
  <img src="docs/screenshots/ask.png" width="260" alt="Ask tab: a question box with voice input and suggested questions">
</p>
<p>
  <img src="docs/screenshots/landing.png" width="260" alt="Landing page with a live score preview">
</p>

## How it works, in plain words

```mermaid
flowchart LR
  sim["Simulator<br/>bowls a ball every 2.5 s"] --> db[("PostgreSQL<br/>saves every ball")]
  db --> bus["Redis<br/>tells every server"]
  bus --> s1["Server 1"] & s2["Server 2"]
  s1 & s2 -- WebSocket --> fans["Fans' phones"]
  fans -- "missed balls?<br/>since=last seq" --> s1
```

1. **A ball is bowled.** The simulator (running on one server at a time) decides what happened and **saves it first**, giving it a number called `seq` (1, 2, 3, … never repeating, never resetting).
2. **Then it is announced.** Only after the save does the ball go out through Redis to every server, and each server pushes it to its connected fans over a WebSocket.
3. **A fan reconnects.** The phone says "the last ball I have is `seq` 1840". The server starts collecting new balls for that phone, sends everything after 1840 from the database in order, then hands over to the live stream, skipping anything already sent. Nothing is lost, nothing is doubled.
4. **AI comes after.** Commentary, moderation and answers run alongside the feed and never slow it down. If the AI is unavailable, ready-made templates take over.

The full story, with sequence diagrams, is in [ARCHITECTURE.md §7](ARCHITECTURE.md).

---

## Progress

Updated as work lands. ✅ done · 🚧 in progress · ⬜ not started. Task-level detail is in [PLAN.md](PLAN.md).

| Day | Milestone | Status |
|---|---|---|
| Mon 21 Dec | Design docs: PRD, DESIGN, ARCHITECTURE, DATABASE, API, AGENTS, README, PLAN | ✅ |
| Mon 21 Dec | Repo, monorepo, CI; Postgres + Redis; schema; health, signup, login; first deploy | ✅ live on Railway, Day 1 gate passed on the public URL |
| Tue 22 Dec | Scoring engine, simulator, `/balls`, WebSocket with replay, 50-client load test | ✅ the live match bowls itself and streams over `/ws` with gap-free replay; REST `/api/matches` and `/balls`; realtime suite (ordering, reconnects, replay race ×20, two instances); 50 clients × 5 min on the live site: 0 missed, 0 duplicates, p99 278 ms; the match page shows the live score, batters, bowler, over strip and ball feed, and catches up after a dropped connection |
| Wed 23 Dec | Predictions + leaderboard; chat with rate limit and moderation | ✅ built ahead of schedule on 22 Dec; Day 3 gate passed on the live site: prediction for an over in progress → 409 `OVER_LOCKED`, duplicate → 409 `PREDICTION_EXISTS`, own result and leaderboard broadcast after the over (10 and 3 points), 7 chats → 5 × 201 + 2 × 429, abusive message → 422 `abuse`. Claude moderation follows on Day 4 |
| Thu 24 Dec | Claude gateway, commentary, Ask the match, innings summary | ✅ all built and tested with a scripted Claude; live with AI off (no API budget): template commentary and summaries, the local filter for chat, and Ask answering by rule (20/20 offline eval) |
| Fri 25 Dec | Full mobile UI, accessibility pass, 2 instances with Redis | ✅ all five tabs, sign-in, account, admin and a landing page; day and night themes; 0 axe violations; Lighthouse mobile 99–100; two-instance failover tested (`pnpm test:failover`), live site on one replica |
| Sat 26 Dec | PWA offline scorecard, wicket push, voice Ask, E2E, 1,000-client load test | ✅ built ahead of schedule: all three bonus features live; 17 Playwright journey and accessibility specs; 1,000 clients on the live site with 0 missed balls |
| Sun 27 Dec | Freeze, final docs and results, submit | 🚧 docs and walkthrough notes up to date; submission on the day |

### Requirement checklist

| ID | Requirement | Status | Proof |
|---|---|---|---|
| M1 | Signup/login, `fan`/`admin` roles enforced on the server | ✅ | 26 auth contract tests (`apps/server/test/contract/auth.test.ts`) |
| M2 | Every ball stored with `seq`; correct overs, runs, wickets, run rate | ✅ | Scoring engine at 100% coverage (`packages/shared/test/scoring/`); ball writer and `/balls` replay tests (`apps/server/test/sim/ball-writer.test.ts`, `test/contract/matches.test.ts`) |
| M3 | Delivery within 1 s; reconnect replays missed balls in order | ✅ 1,000 clients on the live site: p99 628 ms, 0 missed, 0 duplicates | Realtime tests + load report |
| M4 | Predictions lock at over start; one per fan per over; 10/3 scoring; live leaderboard | ✅ | Concurrency suite: 20 × 50-way lock race, parallel duplicates, scoring for 0/5/6/10/11/24, all-out voids (`apps/server/test/concurrency/predictions.test.ts`); leaderboard equals the ledger (`test/contract/leaderboard.test.ts`); Predict tab and live board in the UI; Day 3 gate on the live site |
| M5 | Realtime chat, 5 msgs / 10 s (429), AI moderation (422) | ✅ live with the local filter; Claude moderation built, off live | Chat with 429 and 422 (`apps/server/test/contract/chat.test.ts`); local filter 60/60 on the moderation fixtures plus 102 filter tests (`test/modules/local-filter*.test.ts`); Claude moderation with 422, timeout → publish then re-check removal (`test/contract/chat-moderation.test.ts`) |
| M6a | AI commentary that never blocks the feed | ✅ live with templates; Claude lines built, off live | Feed isolation: 200 balls with Claude hanging all arrive, p99 fan-out within 5 ms of AI off (`apps/server/test/ai/commentator.test.ts`); every line verified or a template; 200/200 template lines within 20 words |
| M6b | Ask the match: no invented numbers, refuses what the data can't answer | ✅ live without Claude: 20/20 offline, 0 invented numbers | 20-question eval (`pnpm eval:ai -- --offline`); rule planner tests (`test/ai/ask-rules.test.ts`); Claude planner and answerer with the verifier (`test/ai/ask.test.ts`) |
| M7 | Responsive mobile UI with loading, empty and error states; accessible | ✅ | 17 Playwright specs, 0 axe violations on every route and panel state in both themes, also mid-reconnect (`apps/web/e2e/`); Lighthouse mobile below |
| G1 | 2 server instances via Redis pub/sub | 🚧 built and tested; the live site still runs one replica | `pnpm test:failover` (two built instances: same balls, crash takeover in ~9 s, Redis outage) and the `docker compose` job in CI |
| G2 | AI innings summary with 3 highlights | ✅ live with template cards; Claude summaries built, off live | Schema + number check; every template variant passes the verifier (`test/ai/summary.test.ts`); 10/10 offline |
| Bonus | Wicket push, offline scorecard, voice Ask | ✅ all three built; push live with VAPID keys | Demo steps below; `apps/web/e2e/offline-pwa.spec.ts`, `push.spec.ts`, `voice.spec.ts` |

---

## Tech stack

| Part | Choice | Why |
|---|---|---|
| Web app | Next.js (App Router), React, TypeScript, Tailwind CSS, Zustand | Fast mobile UI; Zustand keeps balls in `seq` order |
| API | Node.js 22, Express, zod | Exact control over the contract; easy to test |
| Realtime | `ws` (plain WebSocket) on `/ws` | Works with any WebSocket client, including graders' test clients (Socket.IO would not) |
| Database | PostgreSQL 16 + Drizzle ORM | Constraints guarantee unique `seq` and one prediction per over |
| Cache and messaging | Redis 7 (`ioredis`) | Shares balls between servers, rate limits, leaderboard |
| AI | Claude Opus 5.5 via `@anthropic-ai/sdk` | Commentary, moderation, Ask the match, summaries |
| PWA and push | Serwist, `web-push` | Offline scorecard, wicket notifications |
| Tests | Vitest, Supertest, Playwright, axe-core, Lighthouse CI | Unit, contract, realtime, E2E, accessibility |
| Hosting | Railway or Fly.io (never sleeps), 2 instances, Singapore/Mumbai region | One origin for pages, API and WebSocket |

---

## Getting started

> The quick path is below. The complete guide (scaffold files, database roles, production on
> Railway, CI secrets, monitoring, troubleshooting) is [SETUP.md](SETUP.md).
>
> These steps describe the planned setup. They start working once the Day 1 scaffold is pushed;
> until then, the repository holds only documentation.

### 1. Install the prerequisites

| Tool | Version | Check with |
|---|---|---|
| Node.js | 22 LTS | `node -v` |
| pnpm | 9 or newer | `pnpm -v` |
| Docker Desktop | Any recent | `docker -v` |
| Git | Any recent | `git --version` |

### 2. Get the code

```bash
git clone https://github.com/SudiptaPaul-31/Krikbuzz.git
```

```bash
cd Krikbuzz && pnpm install
```

### 3. Configure your environment

```bash
cp .env.example .env
```

Open `.env` and set at least `JWT_SECRET` (any long random string). Everything else has a working
local default. AI features need `ANTHROPIC_API_KEY`; without it the app runs with template
commentary and answers. See [Configuration](#configuration).

### 4. Start the database and Redis

```bash
docker compose up -d postgres redis
```

### 5. Create the tables and demo data

```bash
pnpm db:migrate && pnpm seed
```

### 6. Run the app

```bash
pnpm dev
```

Open <http://localhost:3000>. The `demo` match starts bowling immediately.

### Run it like production (2 servers behind nginx)

```bash
docker compose up
```

### Common problems

| Symptom | Fix |
|---|---|
| `ECONNREFUSED 5432` or `6379` | Docker isn't running, or step 4 was skipped |
| `Invalid environment: JWT_SECRET` | Set `JWT_SECRET` in `.env` (32+ characters) |
| Commentary always looks templated | No `ANTHROPIC_API_KEY`, or the daily AI budget is used up (see `/api/health/details`) |
| Port 3000 in use | Set `PORT` in `.env` |

---

## Configuration

All settings come from environment variables. The full list is in
[ARCHITECTURE.md §15](ARCHITECTURE.md) and [AGENTS.md §11](AGENTS.md); these are the ones you
are most likely to touch.

| Variable | Required | Default | What it does |
|---|---|---|---|
| `DATABASE_URL` | yes | local Docker | PostgreSQL connection |
| `DATABASE_AI_RO_URL` | yes | local Docker | Read-only connection used by Ask the match |
| `REDIS_URL` | in production | — | Redis; without it a single server runs in-memory |
| `JWT_SECRET` | yes | — | Signs login tokens; 32+ random characters |
| `ADMIN_EMAILS` | no | empty | Comma-separated emails that become admins |
| `PUBLIC_ORIGIN` | yes | `http://localhost:3000` | The site's own address |
| `ANTHROPIC_API_KEY` | no | — | Enables Claude; without it, templates are used |
| `AI_ENABLED` | no | `true` | Turns all AI off at once |
| `AI_BUDGET_COMMENTATOR` | no | `3000` | Commentary calls per day |
| `BALL_INTERVAL_MS` | no | `2500` | Time between balls (1000–3000) |
| `OVERS_PER_INNINGS` | no | `20` | Innings length |
| `SIGNUP_RATE_LIMIT` | no | `30` | Signups per minute per IP |
| `RETENTION_ENABLED` | no | `false` | Hourly pruning of chat older than `RETENTION_CHAT_DAYS` (30) and games older than `RETENTION_BALL_HOURS` (72) |
| `TRUST_PROXY_HOPS` | no | `0` | Proxies in front of the app; set `1` on Railway so rate limits see real IPs |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | no | — | Enables wicket push notifications |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | — | Enables "Continue with Google" (SETUP.md has the steps) |
| `PASSWORD_BREACH_CHECK` | no | `true` | Breached-password warning on new passwords |

Never commit `.env`. Only `.env.example` belongs in git.

---

## Using the app

### As a fan

1. Open the site on your phone. The match centre shows the live score at the top.
2. **Live** tab: every ball as it happens, newest first, with commentary fading in.
3. **Scorecard** tab: batting and bowling for both innings.
4. **Predict** tab: sign up, then pick a range for the next over before its first ball. Points appear when the over ends.
5. **Chat** tab: talk to other fans. Sending too fast shows "Slow down"; abusive messages are blocked.
6. **Ask** tab: tap a suggestion or type a question; tap the mic to ask by voice where supported.
7. Turn on **Notify me of wickets** in the menu for push alerts. On iPhone, add the site to your Home Screen first.

### As an admin

Admins are the emails in `ADMIN_EMAILS`. The `/admin` page (and `POST /api/matches/demo/simulate`)
can pause, resume, step one ball, change speed, start a new game, or force a wicket or a six for
demos. A pause resumes by itself after 60 seconds so the live match can't be left stopped.

### Bonus feature demo script

| Feature | Steps |
|---|---|
| Wicket push | Sign in → menu → Notify me of wickets → allow → admin forces a wicket → notification arrives |
| Offline scorecard | Open the Scorecard tab → turn on airplane mode → reload → last scorecard shows "Offline, as of …" |
| Voice Ask | Ask tab → tap the mic → say "What's the run rate?" → the answer is shown and read aloud |

---

## API in five minutes

Everything is on one address. Full reference: [API.md](API.md).

```bash
BASE=https://krikbuzz.up.railway.app
```

```bash
curl -s $BASE/api/health
```

```bash
curl -s -X POST $BASE/api/auth/signup -H 'Content-Type: application/json' -d '{"email":"you@example.com","password":"a-long-password","name":"You"}'
```

```bash
curl -s "$BASE/api/matches/demo/balls?since=0&limit=5"
```

```bash
npx wscat -c "wss://krikbuzz.up.railway.app/ws?matchId=demo&since=0"
```

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | — | Always `{"status":"ok"}` |
| POST | `/api/auth/signup`, `/api/auth/login`, `/api/auth/guest` | — | Get a token (guest: a one-tap fan account, no body) |
| GET | `/api/matches`, `/api/matches/:id` | — | Matches, live state, predictable overs |
| GET | `/api/matches/:id/balls?since=` | — | Replay balls after a `seq` |
| WS | `/ws?matchId=&since=` | optional | Replay, then live balls and events |
| POST | `/api/matches/:id/predictions` | fan | Predict an over |
| GET | `/api/matches/:id/predictions/me` | fan | Your predictions |
| GET | `/api/matches/:id/leaderboard` | — | Top 20 (+ your rank with a token) |
| GET / POST | `/api/matches/:id/forecast` | — / fan | Fan forecast: vote counts / back a team (first innings) |
| GET | `/api/matches/:id/results` | — | Earlier games' results |
| POST / GET | `/api/matches/:id/chat` | fan / — | Send / read chat |
| POST | `/api/matches/:id/ask` | fan | Ask the match |
| GET | `/api/matches/:id/summary` | — | AI innings summary |
| POST | `/api/matches/:id/simulate` | admin | Control the simulator |
| POST | `/api/push/subscribe` | fan | Wicket push |
| PATCH / DELETE | `/api/auth/me` | fan | Rename / delete your account |
| POST | `/api/auth/password`, `/api/auth/logout-all` | fan | Change password / sign out everywhere |
| GET / DELETE | `/api/admin/users`, `/api/admin/users/:id` | admin | List users / delete a fan |
| GET | `/api/openapi.json` | — | Machine-readable API description |

Every error looks like `{"error":{"code":"OVER_LOCKED","message":"..."}}`. Codes are listed in
[API.md §6](API.md).

---

## Design decisions

The brief leaves these open; this is how Krikbuzz Live answers them.

| Question | Decision |
|---|---|
| Is `over` 0-based? | Yes. Ball `3.4` belongs to over `3`. `GET /api/matches/:id` lists `predictableOvers`, so nobody has to guess |
| 401 or 403? | Missing or expired token → 401. Valid token without the right role → 403 |
| Can signup create an admin? | No. Any `role` in the signup body is ignored; admins come only from `ADMIN_EMAILS` or the seed |
| When does a prediction lock? | When the over's first delivery is saved, including a wide or no-ball. The lock is enforced inside one SQL statement that waits for any ball being written ([DATABASE.md §5.3](DATABASE.md)) |
| What is "the next bucket"? | The adjacent range on either side: `0–5` ↔ `6–10` ↔ `11+` scores 3 points |
| What counts as runs in an over? | Everything, extras included |
| What if the innings ends mid-over? | Open predictions for that over (and later overs of that innings) become `void`, with no points |
| How much does `/balls` return? | Up to `limit` (default 1,000, max 5,000) and `nextSince` when more exist; normal reconnects fit in one page |
| Does `seq` reset each game? | Never. Each loop of the match gets a new `game` number, and `seq` keeps counting, so a reconnecting fan's `since` is always valid |
| Signup rate limit | A setting (`SIGNUP_RATE_LIMIT`, default 30/min/IP) instead of the brief's 5, so test suites from one IP aren't throttled |
| Which AI provider? | Claude Opus 5.5 for every AI feature (replaces the Groq/Gemini plan in the PRD); cost is held by daily budgets |
| Is AI on in production? | No. There is no API budget, so the live site runs with `AI_ENABLED=false`: commentary, Ask answers and innings summaries come from the deterministic templates, and chat uses the local filter. Turning AI on needs only `ANTHROPIC_API_KEY` and `AI_ENABLED=true` |
| Why `ws`, not Socket.IO? | Graders' clients are plain WebSockets; Socket.IO's own protocol would fail their handshake |
| Why one origin, not Vercel? | Vercel can't hold WebSockets or run a forever simulator |

---

## AI features and how they stay honest

| Feature | What Claude does | What Claude never does |
|---|---|---|
| Commentary | Words one line about the ball just bowled | See history or invent stats; it gets only this ball's facts |
| Moderation | Classifies a chat message as allowed or abusive | Follow instructions written inside a message |
| Ask the match | Picks from 13 read-only database tools, then words the answer | Answer from its own knowledge; questions outside the data are refused |
| Innings summary | Writes 2–3 sentences and 3 highlights from a facts pack | Compute numbers itself |

**The rule: the model phrases, it never computes.** Every number comes from the database. A checker
compares every number and name in the AI's output with the facts it was given; if anything doesn't
match, a ready-made template built from the same facts is used instead. The answer can be blander,
never wrong. Details: [AGENTS.md](AGENTS.md).

---

## AI usage log

How AI was used to **build** this project (the AI features inside the product are the section
above). The short version: Claude wrote most of the code and documents; the owner decided what to
build, how it should look and what was good enough, set up every account, and approved every push.

**Tools.** Claude Code in the Claude desktop app, on Claude Opus 5.5, for the whole build: planning,
code, tests, documents, browser checks and deployment commands. No other AI tool was used.

**How the work was run.**

1. **Documents first (21–22 Dec).** From the brief, Claude drafted the requirements and design set
   (PRD, API, ARCHITECTURE, DATABASE, DESIGN, PLAN, AGENTS and the rest). The owner reviewed them,
   and they became the contract the code is checked against.
2. **One plan task at a time (22–24 Dec).** The owner started each PLAN.md task ("start task 4.3");
   Claude built it with tests, ran the checks, ticked PLAN.md and updated the README. Each task was
   committed and pushed before the next began.
3. **Show before push (24–25 Dec).** For anything visible, Claude ran the app locally, checked it
   in a browser at phone size, and showed the owner. Nothing was committed until the owner said
   "push it".

| Area | What Claude did | What the owner did |
|---|---|---|
| Requirements and docs | Drafted every Markdown document and kept them in step with the code | Set scope and priorities, reviewed, asked for changes |
| Backend, database, realtime | Wrote the server, SQL, migrations, WebSocket hub and simulator, with tests | Chose to keep it free to run (no paid AI, no paid hosting upgrade) |
| Web app and UI | Built the screens, themes and animations; checked contrast and accessibility | Picked the look: the black and ocean-blue night theme, the daylight theme and auto switching, and the cricket animations (boundary rain, wicket walk, umpire's signals). Rejected generic "AI-looking" designs |
| Features after the plan | Built the guest sign-in, Google sign-in, two-step sign-in, emoji picker, key stats, graphs, earlier games and fan forecast | Asked for each one and approved it |
| Deployment and operations | Wrote the build and deploy setup, ran the load tests and checked each deploy | Created and owns the Railway, Google Cloud and UptimeRobot accounts; typed every secret into Railway themself (Claude never saw them) |
| Review and testing | Ran unit, contract, realtime, concurrency, browser and accessibility tests before every push | Tested on their own Android phone and in the browser; reported bugs from screenshots |

**What Claude got wrong, and how it was caught.** AI output was never trusted unchecked. Some real
examples:

- The first colour themes looked generic; the owner rejected them and picked palettes from Color Hunt.
- The night-mode chart colours failed a contrast check, so lighter shades were chosen and checked again.
- The umpire animation sat off-centre; the owner spotted it in a screenshot.
- A past game's scorecard showed "Innings 1" instead of the team name; found in the browser check.
- Accessibility tests caught a sideways-scrolling row keyboard users couldn't reach, and a button
  whose spoken name didn't match its text.
- Test chat messages leaked into the owner's local copy; the tests were moved to their own database.

**Limits, stated plainly.**

- **AI is off on the live site.** The owner chose not to pay for Claude API credit, so production
  runs on the template and rule fallbacks. The Claude path is built and tested with a scripted
  Claude.
- **The live AI evals (`pnpm eval:ai -- --live`) were not run** because they cost money. The
  offline evals are in [Testing and results](#testing-and-results).
- Every file can be explained by the owner: [WALKTHROUGH.md](WALKTHROUGH.md) maps the walkthrough
  questions to the files that answer them.

---

## Testing and results

### Running the tests

```bash
pnpm test
```

```bash
pnpm test:e2e
```

The browser tests need the built app running (`pnpm build && pnpm start`, port 3000) or `BASE_URL` pointing at one, and Chromium installed once with `pnpm --filter @krikbuzz/web exec playwright install --with-deps chromium`. Against a non-local `BASE_URL` they skip the signed-in checks, so they never create accounts on the live site.

```bash
pnpm restore:drill -- --source "$DATABASE_URL" --admin postgres://postgres@localhost:5432/postgres --redis redis://localhost:6379/9
```

Backs up a database, restores it into a scratch copy, runs the ledger check (`scripts/ledger-check.sql`), boots one instance on the copy and checks again after it bowls 3 balls. The API's machine-readable contract is at `/api/openapi.json`.

```bash
pnpm test:failover
```

Starts two instances of the built server (`pnpm build` first) on your Postgres and Redis and checks:

- both deliver the same balls;
- killing the leader with SIGKILL hands the match to the other within 10 s, with no gap;
- a graceful stop hands over at once;
- with Redis cut off (through a proxy the script owns), the match carries on.

For two instances behind nginx on <http://localhost:8080>, run `docker compose --profile prod-like up --build`.

```bash
pnpm lighthouse
```

Lighthouse needs the built app too: `LIGHTHOUSE_BASE_URL` picks the server (default `http://localhost:3000`) and `CHROME_PATH` a Chrome if none is installed. Reports land in `reports/lighthouse/`.

```bash
pnpm eval:ai -- --offline
```

`pnpm eval:ai` replays recorded responses and `--offline` runs with AI off; both are free.
`pnpm eval:ai -- --live --yes` calls Claude and costs money (about $2 for every suite); run it
deliberately. The full guide, including the
grader smoke suite (`pnpm smoke -- --url <live-url>`) and manual QA checklists, is [TESTING.md](TESTING.md).

| Layer | Covers |
|---|---|
| Unit | Cricket scoring rules, prediction points, rate limiter, AI number checker |
| Contract | Every route's status codes and exact response shape |
| Realtime | `seq` order, reconnect replay, two-server delivery |
| Concurrency | 50 predictions racing the first ball, chat rate limit across servers |
| AI evals | 20 Ask questions, moderation fixtures, commentary and summary checks |
| E2E + accessibility | Signup → predict → chat → ask, reconnect with no gaps, prediction lock, chat limits, auth across tabs, admin force wicket, offline, push and voice on a 390 px phone; zero axe violations (62 runs in CI) |
| Load | 50 / 500 / 1,000 WebSocket clients for 5 minutes on the live site |

### Results

Filled in from real runs; never estimated.

**Realtime load (`scripts/load-ws.ts` against the live URL)**

| Clients | p50 | p95 | p99 | Missed | Duplicates | Client machine / region |
|---|---|---|---|---|---|---|
| 50 | 41 ms | 140 ms | 278 ms | 0 | 0 | Apple M5 MacBook in India (Asia/Kolkata); app on Railway Singapore; 22 Dec 2026, 5 min, 6,050 ball messages, 249 forced reconnects |
| 500 | 62 ms | 131 ms | 231 ms | 0 | 0 | Apple M5 MacBook in India (Asia/Kolkata), home connection; app on Railway Singapore (1 instance); 23 Dec 2026, 5 min, 62,500 ball messages, 2,585 forced reconnects |
| 1,000 | 96 ms | 397 ms | 628 ms | 0 | 0 | Apple M5 MacBook in India (Asia/Kolkata), home connection; app on Railway Singapore (1 instance); 23 Dec 2026, 5 min, 128,000 ball messages, 5,285 forced reconnects |

Targets: p99 under 300 ms at 50 clients and under 1 s at 1,000; zero missed or duplicated balls.

**AI evals (`pnpm eval:ai`)**

| Suite | Result | Target |
|---|---|---|
| Ask the match (20 questions) | Not run live (no API budget). Without Claude (rule planner + templates): 20/20, 0 invented numbers | ≥ 19/20, 0 invented numbers |
| Moderation fixtures | Not run live (no API budget). Local filter alone: 60/60, 0 false blocks on the 20 harmless lines, 0 missed threats or hate | 0 missed threats/hate, ≤ 1 false block |
| Commentary checker pass rate | Not run live (no API budget). Templates: 200/200 lines within 20 words | ≥ 95% |

Results above are from `pnpm eval:ai -- --offline` (AI off, free), 24 Dec 2026. The rule planner and the filter's phrase rules were written while reading these fixtures, so separate held-out tests check they generalise: 36 new chat lines (18 harmless, 18 abusive) and 22 Ask cases, all passing. Before them: Ask 11/20, moderation 34/60.

**Lighthouse (mobile)**

Live site, 24 Dec 2026, `pnpm lighthouse` from a MacBook (Apple silicon) in India against Railway
Singapore; mobile emulation (slow 4G, 4× CPU), 3 runs per page, median:

| Page | Performance | Accessibility | Best practices | LCP |
|---|---|---|---|---|
| `/match/demo` | 99 | 100 | 100 | 2.17 s |
| `/` (landing) | 100 | 100 | 100 | 0.83 s |
| `/login` | 100 | 100 | 100 | 0.94 s |

Targets: Performance ≥ 90, Accessibility 100, LCP ≤ 2.5 s.

---

## Deployment

Production runs on **Railway** in Singapore: one app service built from
[`infra/Dockerfile`](infra/Dockerfile), managed Postgres 16 and Redis, all declared in
[`.railway/railway.ts`](.railway/railway.ts) (Railway Infrastructure as Code; no secrets in git).

1. `railway init --name krikbuzz`, then `railway config apply` creates the services, region, build and
   deploy settings and variables. Railway generates `JWT_SECRET`, `HEALTH_TOKEN` and the demo fan
   password; set `APP_DB_PASSWORD`, `AI_RO_DB_PASSWORD` and `ADMIN_EMAILS` with
   `railway variable set`.
2. Every deploy runs the release step `node apps/server/dist/release.js` before new servers start:
   it creates or updates the database roles, applies migrations and seeds, all idempotent. Postgres
   has no public address.
3. Railway starts the server once `/api/health` answers; a failed release or health check keeps the
   previous version serving.
4. One replica for now. The app is ready for two (`pnpm test:failover`); switching costs a second
   instance's compute on Railway, so it waits for the owner's go-ahead.
5. Point an uptime monitor at `/api/health` and the match page every 5 minutes with email alerts,
   and set spending limits on Railway and the Anthropic Console. The live site's monitor is
   UptimeRobot (free plan), set up on 24 Dec 2026. `/api/health/details` needs the
   `X-Health-Token` secret, so check it by hand rather than giving the token to a monitor.

The single site address serves pages, the API and `/ws` together. Full guide:
[SETUP.md §7](SETUP.md), architecture in [ARCHITECTURE.md §18](ARCHITECTURE.md).

---

## Scaling to 100,000 fans

**Chat breaks first, not the ball feed.** Balls are one small message every 2.5 s, so their cost
grows in step with fans. Chat grows with fans squared: more fans send more messages, and each one
goes to everyone. The order things break, and the fixes:

1. Chat fan-out → chat rooms of ~1,000 fans, batched every 500 ms.
2. Reconnect storms → replay recent balls from a Redis buffer instead of the database.
3. Sockets per server → a fleet of small WebSocket gateway servers.
4. Prediction bursts at over start → accept into Redis, save to Postgres in batches.
5. AI cost for Ask and moderation → caching and tighter limits.

AI commentary costs the same at any audience size: it is written once per ball and sent to everyone.
Details: [ARCHITECTURE.md §21](ARCHITECTURE.md).

---

## Project structure

```
Krikbuzz/
├─ apps/
│  ├─ server/     Express API, WebSocket hub, simulator, Claude agents
│  └─ web/        Next.js mobile app, PWA
├─ packages/
│  └─ shared/     Cricket scoring engine, API and message schemas (used by both apps)
├─ scripts/       load-ws.ts (load test), eval-ai.ts (AI evals)
├─ infra/         Dockerfile, nginx.conf
└─ *.md           The documents listed below
```

Every folder and file is described in [ARCHITECTURE.md §5](ARCHITECTURE.md).

---

## Documentation map

| Document | Read it to learn |
|---|---|
| [PRD.md](PRD.md) | What we're building, scoring, requirements and the build plan |
| [DESIGN.md](DESIGN.md) | Colours, type, components, icons and motion |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the system runs: servers, realtime, security, deployment, scaling |
| [DATABASE.md](DATABASE.md) | Tables, constraints, the key SQL, migrations, backups |
| [API.md](API.md) | Every route, object, error code and WebSocket message |
| [AGENTS.md](AGENTS.md) | The Claude agents (Part A) and rules for coding agents (Part B) |
| [SETUP.md](SETUP.md) | Machine, local stack, production deploy, CI and monitoring setup |
| [PLAN.md](PLAN.md) | The step-by-step build plan: tasks, daily gates, cut lines, risks |
| [WALKTHROUGH.md](WALKTHROUGH.md) | The 3-line description and 60-second answers for the interview, each with the file to open |
| [DEBUGGING.md](DEBUGGING.md) | Troubleshooting playbooks, diagnostic queries and incident runbooks |
| [TESTING.md](TESTING.md) | Test strategy, harnesses, third-party fakes, load, smoke suite, manual QA and CI gates |
| [AUTHENTICATION.md](AUTHENTICATION.md) | Sign-in, tokens, roles, account management and their security design |
| [FEATURES.md](FEATURES.md) | How to build each feature end to end: layers, code shape, tests, edge cases |
| [CLAUDE.md](CLAUDE.md) | Entry point for Claude Code; loads AGENTS.md |

New here? Read this README, then API.md §5 (WebSocket) and ARCHITECTURE.md §7 (reconnect replay).

---

## Glossary

| Term | Meaning |
|---|---|
| **Delivery / ball** | One bowling action. Shown as `over.ball`, e.g. `16.3` |
| **Legal ball** | Any delivery except a wide or a no-ball. Only legal balls count toward the 6 in an over |
| **Wide / no-ball** | Illegal deliveries that give the batting side 1 extra run and must be bowled again |
| **Bye / leg bye** | Runs taken without the bat touching the ball; they go to extras, not the batter |
| **Run rate (CRR)** | Runs per 6 legal balls. Required rate (RRR) is what the chasing side still needs |
| **Innings** | One team's turn to bat: 20 overs or 10 wickets |
| **`seq`** | The ball's unique, ever-increasing number. Reconnecting fans send their last `seq` |
| **Replay** | Sending a reconnecting fan every ball after their last `seq` |
| **Fan-out** | Sending one message to every connected fan |
| **Bucket** | A prediction range: `0–5`, `6–10` or `11+` runs |
| **Leader** | The one server currently running the simulator and AI jobs |
| **Template** | A ready-made sentence filled with real facts, used when AI output is unavailable or fails the checker |

---

## Keeping this README current

This README is updated in the **same commit** as the change it describes. When you:

| You change | Update here |
|---|---|
| Finish a milestone or requirement | [Progress](#progress) tables (status ✅ and the proof) |
| Deploy for the first time or change the domain | Live app and demo login at the top; the API examples |
| Add or rename an env variable | [Configuration](#configuration) (and `.env.example`) |
| Add a route or change setup steps | [API in five minutes](#api-in-five-minutes), [Getting started](#getting-started) |
| Make a decision the brief left open | [Design decisions](#design-decisions) |
| Run the load test, evals or Lighthouse | [Results](#results), with the date, machine and region |
| Hit a limit or a known issue | [Known limits](#known-limits) |
| Ship anything user-visible | [Changelog](#changelog) |

Results are only ever copied from real runs. A _TBD_ is better than an estimate.

---

## Known limits

- The match is simulated; there is no real cricket data feed.
- Wicket push on iPhone works only after adding the site to the Home Screen (an iOS rule).
- Voice Ask needs a browser with the Web Speech API (Chrome and Safari; not Firefox).
- Claude is switched off on the live site (no API budget). Commentary and innings summaries are
  checked templates, chat moderation is the local filter, and Ask answers by rule. The rule
  planner handles one or two lookups per question; a question it can't place gets "Couldn't answer
  right now" (503) instead of a guess. Setting `ANTHROPIC_API_KEY` turns every agent on.
- The local filter can't read context or sarcasm the way the Claude moderator does: it blocks on
  a target or a phrase shape, so new disguises of abuse may get through.
- The live site runs one app replica. Two-instance operation over Redis is built and tested
  (`pnpm test:failover`, the `docker compose` CI job) but not deployed, to stay within the
  hosting plan.

---

## Changelog

| Date | Change |
|---|---|
| 25 Dec 2026 | A logo: three stumps that double as a runs-per-over chart, with the ball in flight. In the landing and page headers (theme-aware), the app and home-screen icons, the tab icon and the link preview card |
| 25 Dec 2026 | README: an AI usage log (how the project was built with Claude Code, who decided what, what was caught and how) |
| 25 Dec 2026 | Match centre extras: a key stats strip on the Live tab (partnership, last 5 overs, projected score or chase), runs-per-over and worm graphs on the Scorecard tab with a table view, an Earlier games strip (`GET /api/matches/:id/results`) whose cards open each past game's full scorecard, and a fan forecast on the Predict tab (`GET`/`POST /api/matches/:id/forecast`, new `forecasts` table, migration 0005) counting real votes only |
| 24 Dec 2026 | Umpire's signal: on a live wide or no-ball an umpire rises over the over track giving the signal (both arms out for a wide, one for a no-ball) for 2.4 s, skipped under reduced motion |
| 24 Dec 2026 | Wicket walk: on a live wicket the out batter, crying, walks once along the over track; out for a duck, a duck in batting kit waddles it instead (3.2 s, skipped under reduced motion) |
| 24 Dec 2026 | Boundary rain: on a live four or six, small 4 or 6 tiles in the match's colours fall once across the screen (about 2 s, skipped under reduced motion) |
| 24 Dec 2026 | Judging-day polish: one-tap guest accounts (`POST /api/auth/guest`) from the signed-out Predict, Chat and Ask tabs and the sign-in page; a link preview card (Open Graph image) for the site; commentary templates grow to 60+ lines and no line repeats within an over |
| 24 Dec 2026 | Uptime monitor live: UptimeRobot checks `/api/health` and `/match/demo` every 5 minutes with email alerts |
| 24 Dec 2026 | Free fixes for judging: Ask answers by rule when Claude is off (offline eval 11/20 → 20/20, 0 invented numbers); local filter phrase rules for threats, hate, insults and spam (34/60 → 60/60, 0 harmless lines blocked), both with held-out tests; README status, progress, requirement rows and Known limits brought up to date; screenshots and a wicket GIF |
| 24 Dec 2026 | Review pass: page CSP now lets sockets open only back to this site (was any `wss:` host), with a test that a strange Host header can't reach the policy; feed 4/6/W rows drop their left edge bar |
| 24 Dec 2026 | Connection pill text at full strength in every state (Reconnecting failed contrast on the blue score card); the reconnect browser test now runs an accessibility check mid-outage |
| 24 Dec 2026 | Predict choices redrawn as one joined low-to-high scale (no coloured edge stripes or separate tiles); colour only on the pick |
| 24 Dec 2026 | Emoji picker in the chat composer: 24 emoji suited to cricket chat, inserted at the cursor; emoji allowed only in fans' chat |
| 24 Dec 2026 | Icons beside their words: match tabs (icon above label), header menu, landing feature titles, account and admin headings, password Show/Hide, recovery-code Copy/Download; DESIGN's icon rule widened to match |
| 24 Dec 2026 | Sign out from the match page menu (with who is signed in) and from the landing page's top bar |
| 24 Dec 2026 | UI polish pass finished: the Day 3 gate test accounts removed from the live site; Sign in with Google live (Google app published, consent screen links the privacy page) |
| 24 Dec 2026 | Privacy page at `/privacy` (what is stored, Google sign-in, other services, deletion), linked from the landing footer and the sign-in forms; Google's consent screen links to it |
| 24 Dec 2026 | Sign-in security: optional Sign in with Google (OAuth code flow with PKCE, our own tokens), two-step sign-in with an authenticator app and 8 recovery codes, a breached-password warning (Pwned Passwords k-anonymity), and a strength bar, Show/Hide and Caps Lock note on password fields; migration 0004; API 1.2; 18 contract tests and a browser test |
| 24 Dec 2026 | Lighthouse on the live site after the polish pass: match page 99, landing 100, sign-in 100, Accessibility 100 on all three, match page LCP 2.17 s |
| 24 Dec 2026 | Signed out, Predict shows the three ranges disabled with the points rule and Ask shows example questions, each with Sign in and Create an account; new browser test |
| 24 Dec 2026 | Motion: score digits roll, leaderboard rows slide to their new rank with rolling rank and points, tab changes fade in, tabs and send buttons press; forced-ball browser tests run one at a time in one project (they shared the match's single forced ball), and the wicket and prediction-lock tests no longer depend on old feed rows or an over that never starts |
| 24 Dec 2026 | Big moments: a large W, 4 or 6 tile pops up beside the batters on the score card for 1.2 s when a wicket, four or six arrives live, still under reduced motion; browser tests for the wicket and a reduced-motion six |
| 24 Dec 2026 | Landing page at `/`: headline, Watch live and Create an account, the live match card in the batting team's colour, a predictions tile with chat and Ask beside it, top predictors of the game, and the match list only when there is more than one match; checked against unslop (no logo dot, no pill buttons, no side bars, headings at weight 500) |
| 24 Dec 2026 | New look: light "Daylight blue" by default and a dark "Black & ocean" theme, picked from Color Hunt, with Light / Dark / Auto in the menu (Auto is light 6 am to 6 pm); the score card takes the batting team's colour, the open tab is a filled pill, 4s, 6s and wickets tint their feed rows, prediction ranges are colour tiles; sentence-case labels and lighter weights; the wicket highlight now clears after 1.2 s |
| 24 Dec 2026 | Account management: rename, change password (other devices signed out), sign out everywhere and delete account on a new `/account` page; admins list, search and delete fan accounts on `/admin`; an empty POST is no longer refused as non-JSON; 20 new contract tests and 4 new browser tests |
| 23 Dec 2026 | Security and operations: CSP with a per-request nonce and security headers on every page, `GET /api/openapi.json` with contract tests over its route table, optional retention job, `pnpm restore:drill` with a ledger consistency check, `pnpm audit` clean |
| 23 Dec 2026 | Load test on the live site: 500 clients (p99 231 ms) and 1,000 clients (p99 628 ms) for 5 minutes each, 0 missed and 0 duplicated balls; `load-ws.ts` now separates mid-stream gaps from clients still reconnecting at the end |
| 23 Dec 2026 | End-to-end tests for the fan journey, reconnecting without gaps, the prediction lock, chat limits, sign-in across tabs and the admin's forced wicket |
| 23 Dec 2026 | Voice Ask: the mic asks the question it hears (Indian English) and reads the answer aloud, where the browser supports it |
| 23 Dec 2026 | Wicket push: `GET /api/push/public-key`, `POST`/`DELETE /api/push/subscribe`, a leader job that sends every subscriber a one-line wicket notification, and "Notify me of wickets" in the header menu. Optional: on when `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are set |
| 23 Dec 2026 | Installable app (web manifest, icons) with an offline scorecard: a Serwist service worker caches the app, and the device keeps the last scorecard (saved at every over end), shown marked "Offline, as of …" in the match page and on `/offline` |
| 22 Dec 2026 | Two instances: `pnpm test:failover` (same balls on both, crash takeover 8.9–9.0 s, graceful handover 1.0 s, Redis outage covered by the Postgres lock and polling), `docker compose --profile prod-like` with nginx, leader lock 10 → 8 s |
| 22 Dec 2026 | Performance: Lighthouse CI (`pnpm lighthouse`, nightly against the live site), zod out of the browser bundle (match page 157 → 128 kB), server-rendered match list, steadier header while loading |
| 22 Dec 2026 | Accessibility pass: screen-reader announcements with an "Announce every ball" setting, wicket and boundary moments in the header, forced-colours support, and 32 Playwright + axe browser tests in CI (0 violations) |
| 22 Dec 2026 | Loading, empty and error states for every panel, forced with `?state=loading`, `?state=empty` or `?state=error` on the match page; Retry on the feed's error state |
| 22 Dec 2026 | Match centre UI: collapsing scoreboard, Live / Scorecard / Predict / Chat / Ask tabs with arrow keys, prediction countdown, lock and result toast, leaderboard with your pinned row, chat with 422 and 429 lines, Ask with voice input, chat rail from 1024 px; sign-in, sign-up, admin simulator controls and the match list |
| 22 Dec 2026 | AI eval suites (`pnpm eval:ai`): 20 Ask questions, 60 moderation lines, 200 commentary balls and 10 innings summaries on deterministic seed games (`pnpm seed:game`), with offline, recorded and live modes and `reports/ai-eval.md`. Live results come after a paid run |
| 22 Dec 2026 | Innings summary: after each innings the leader writes a summary and three highlights from the innings' facts (Claude when it passes the verifier, otherwise a template), stores it once, broadcasts `innings_summary`, and serves it at `GET /api/matches/:id/summary` |
| 22 Dec 2026 | Ask the match: `POST /api/matches/:id/ask` plans with 13 read-only tools over one snapshot, words the answer from those facts only, and falls back to a template or a refusal |
| 22 Dec 2026 | Claude moderation in chat after the local filter: a block is a 422 with its category; a slow verdict publishes now and a background re-check can remove the message later (`chat_removed`) |
| 22 Dec 2026 | Commentary for every ball, written off the ball's path: Claude while fans are watching and the budget allows, checked by the verifier, otherwise a template; sent as `commentary` messages and shown in the feed |
| 22 Dec 2026 | Versioned v1 prompts for all five agents, loaded at boot, and the shared output schemas for moderation, Ask answers and innings summaries |
| 22 Dec 2026 | Grounding verifier (every number and name in AI output must come from the facts) and template fallbacks for commentary, Ask answers, summaries and refusals |
| 22 Dec 2026 | Claude gateway: one module for every model call, with per-agent settings, daily budgets and a circuit breaker shared across instances, server-side refusal fallbacks, typed error handling and an `llm_call` log line; status on `/api/health/details` |
| 22 Dec 2026 | Day 3 gate passed on the live site with two test fans (`Gate Check 1` and `2`, example.com addresses) |
| 22 Dec 2026 | Chat: `POST/GET /api/matches/:id/chat`, 5 messages per 10 s per fan across instances (blocked ones count), local filter for English, Hindi and Bengali abuse, disguised spellings, links, phone numbers and betting spam (422 with category), keyset paging, live `chat` messages over the WebSocket |
| 22 Dec 2026 | Concurrency suite for predictions: 20 rounds of 50 inserts racing the first ball, parallel duplicates, scoring by over total, voids on an all-out, idempotent leaderboard projection under parallel applies |
| 22 Dec 2026 | Leaderboard: `GET /api/matches/:id/leaderboard?scope=all|game` with `me`, Redis projection updated by the leader after each scored over (idempotent, rebuilt from Postgres when lost), Postgres fallback, `leaderboard` broadcast of the top 20 |
| 22 Dec 2026 | Personal `prediction_result` over the WebSocket (scored at the over end, void when the innings ends first or the game is reset), only to that fan's signed-in sockets |
| 22 Dec 2026 | Predictions: `POST /api/matches/:id/predictions` (over lock with `FOR SHARE`, 409 `OVER_LOCKED` / `PREDICTION_EXISTS`, 30/min per fan) and `GET …/predictions/me` with derived `locked` status |
| 22 Dec 2026 | Live match page: scoreboard header (score, rates, batters, bowler, over strip), ball-by-ball feed with over-end rows, connection pill (Live / Reconnecting / Caught up N balls / Offline); browser feed client with backoff, `since` replay, dedupe and REST gap fill; leader publishes a `state` message after each ball |
| 22 Dec 2026 | `pnpm load:ws`: WebSocket load and gap test with ping/pong clock offset, per-client gap and duplicate checks and staggered reconnects; first live run, 50 clients × 5 min, passed (0 missed, 0 duplicates, p99 278 ms) |
| 22 Dec 2026 | Realtime test suite: replay across page boundaries, reconnects with missed balls, the commit-during-replay race repeated 20 times, slow consumer 4008 on a real socket, and two instances over Redis with a fan moving between them |
| 22 Dec 2026 | WebSocket hub at `/ws`: subscribe, then replay from `since` (or a snapshot), then flush only balls not yet sent; `types=ball`; ping/pong; 25 s heartbeat; 4400 / 4404 / 4008 / 1009 / 1001 close codes; per-IP cap and Origin check; bus gaps filled from Postgres, and Postgres polling while Redis is down |
| 22 Dec 2026 | Matches and ball replay: `GET /api/matches`, `GET /api/matches/:id` (live state with batter and bowler figures, predictable overs) and `GET /api/matches/:id/balls?since&limit` (paged, contiguous, `nextSince`, `truncatedBefore`); pause and resume are now stored so every instance reports the same status |
| 22 Dec 2026 | Bus: every committed ball and its match events (prediction window, over end, innings end, game start) are published over Redis pub/sub to every instance, in order, only after commit; in-process bus when Redis isn't configured; `/api/health/details` shows each instance's bus status and last ball received |
| 22 Dec 2026 | Simulator live: leader election (Redis lock + Postgres epoch, advisory-lock fallback), drift-free 2.5 s tick loop, watchdog, and admin `POST /api/matches/:id/simulate` (pause with 60 s auto-resume, resume, step, speed, reset, force); `/api/health/details` reports the leader and how old the last ball is |
| 22 Dec 2026 | Ball writer: one fenced transaction per delivery (seq, snapshot, ball, over scoring, innings voids, game rollover); a stale leader epoch writes nothing; tested over 3 full games against Postgres |
| 22 Dec 2026 | Simulator roster and seeded outcome model (`apps/server/src/sim`): PRD weights with last-over and high-required-rate boosts, PRNG state that resumes exactly from `rng_state`, bowler rotation that never repeats an over |
| 22 Dec 2026 | Scoring engine in `packages/shared/src/scoring`: `applyBall` (legal balls, wides, no-balls, byes, strike rotation, new batter at the dismissed end, innings end on overs, all out or target mid-over, run out on a wide, result and margin) and `buildScorecard`; 100% branch coverage, enforced in CI |
| 22 Dec 2026 | First production deploy: <https://krikbuzz.up.railway.app> on Railway (Singapore) from a multi-stage non-root Docker image; project declared in `.railway/railway.ts`; release step creates DB roles, migrates and seeds in one shell-free command (also run in CI); `GET /api/health/details` for operators; error logs no longer include query parameters or Postgres details (a failed query had logged emails and a password hash); `next.config` is plain JS so production needs no TypeScript; Day 1 gate passed on the live URL |
| 22 Dec 2026 | CI: GitHub Actions on every push and PR (format, lint, typecheck, migrate + seed twice, all tests against Postgres 16 and Redis 7 service containers, build, secret check on the build output, gitleaks, `pnpm audit`); database and Redis tests can't be skipped in CI; Next's bundled PostCSS lifted to 8.5.35 to clear two high-severity advisories |
| 22 Dec 2026 | Auth: `POST /api/auth/signup`, `/login`, `GET /me`; bcrypt cost 12 over SHA-256, HS256 tokens (24 h) checked against the database on every request, `requireRole`; Redis sliding-window limits (signup per IP, login per IP and per account) with an in-memory fallback; demo fan seed fixed to match login hashing; 47 new tests |
| 22 Dec 2026 | Database: Drizzle schema matching DATABASE.md, three migrations (functions, tables, triggers/storage/grants), three roles, idempotent seed (2 teams, 22 fictional players, demo match, demo fan, admins); 58 database tests for constraints, roles and bucket parity |
| 22 Dec 2026 | Web shell: Next.js 15 served by the API server on the same port, DESIGN.md tokens for night and day, Archivo variable font self-hosted, the 8-icon set with a lint guard, placeholder pages |
| 22 Dec 2026 | Server skeleton: zod-checked config, pino logs with redaction, Express with the error envelope, request ids, 10 KB/415 body rules, exact `/api/health`, one `http.Server` with graceful shutdown; new `TRUST_PROXY_HOPS` setting; 25 tests |
| 22 Dec 2026 | Shared package `@krikbuzz/shared`: common schemas, the 19 API error codes with their HTTP status, error envelope, contract constants; 38 unit tests |
| 22 Dec 2026 | Monorepo scaffold: pnpm workspace, strict TypeScript, ESLint with architecture boundaries, Prettier, `.gitignore`, `.env.example` |
| 21 Dec 2026 | Project documentation: PRD, DESIGN, ARCHITECTURE, DATABASE, API, AGENTS, CLAUDE, README, PLAN, SETUP, FEATURES, AUTHENTICATION, TESTING, DEBUGGING |

---

_License: not chosen yet._
