// WebSocket load and gap test (PRD §14 "Measuring latency honestly", TESTING §9.1).
//
//   pnpm load:ws -- --url wss://krikbuzz.up.railway.app/ws --clients 50 --minutes 5 \
//     --reconnect-every 60 --where "MacBook Air M2, home Wi-Fi, Kolkata" --out reports/load-50.md
//
// N clients follow the live match. Each estimates its clock offset from `ping`/`pong` (median of
// 5), so latency is `receivedAt − ts − offset` with `ts` stamped by the server when it sends. Each
// checks that every ball's seq is the previous + 1, and reconnects on a staggered timer with
// `since=lastSeq`, so the replay path is under test too. The report is Markdown; the exit code
// is 1 when a ball was missed or duplicated, or p99 is over the bar.
// Uses Node's built-in WebSocket client (Node 22), so it needs no extra package.
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  // `pnpm load:ws -- --url …` passes the `--` through; skip it.
  args: process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--')),
  options: {
    url: { type: 'string' },
    match: { type: 'string', default: 'demo' },
    clients: { type: 'string', default: '50' },
    minutes: { type: 'string', default: '5' },
    'reconnect-every': { type: 'string', default: '60' },
    ramp: { type: 'string', default: '50' },
    'p99-bar': { type: 'string', default: '300' },
    where: { type: 'string' },
    out: { type: 'string' },
  },
});

if (!args.url) {
  console.error('usage: load-ws --url wss://host/ws [--clients 50] [--minutes 5] [--out file.md]');
  process.exit(2);
}
const WS_URL = args.url;
const MATCH = args.match!;
const CLIENTS = Number(args.clients);
const DURATION_MS = Number(args.minutes) * 60_000;
const RECONNECT_MS = Number(args['reconnect-every']) * 1000;
const RAMP_PER_S = Number(args.ramp);
const P99_BAR = Number(args['p99-bar']);
const PINGS = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

/** The match's latest seq over REST, so clients start at the live edge. */
async function headSeq(): Promise<number> {
  const http = new URL(WS_URL);
  http.protocol = http.protocol === 'wss:' ? 'https:' : 'http:';
  http.pathname = `/api/matches/${encodeURIComponent(MATCH)}`;
  http.search = '';
  const res = await fetch(http);
  if (!res.ok) throw new Error(`GET ${http.pathname} → ${res.status}`);
  const body = (await res.json()) as { state: { lastSeq: number } };
  return body.state.lastSeq;
}

interface Stats {
  latencies: number[];
  balls: number;
  missed: number;
  /** Of `missed`: balls skipped mid-stream (a seq jump), as opposed to not caught up at the end. */
  gaps: number;
  /** Of `missed`: clients still behind (reconnecting) when the run ended. */
  behindAtEnd: number;
  duplicates: number;
  plannedReconnects: number;
  unplannedCloses: Map<number, number>;
  offsets: number[];
}

const stats: Stats = {
  latencies: [],
  balls: 0,
  missed: 0,
  gaps: 0,
  behindAtEnd: 0,
  duplicates: 0,
  plannedReconnects: 0,
  unplannedCloses: new Map(),
  offsets: [],
};

/** (receivedAt, ts) of balls whose connection never learned its clock offset. */
const orphans: Array<[number, number]> = [];

/** Set when the run ends: balls bowled after it are not counted (they would inflate the totals). */
let cutoffSeq: number | null = null;

class Client {
  lastSeq: number;
  /** The last connection's offset: used for balls on a connection that closed before its pongs. */
  private lastOffset: number | null = null;
  private ws: WebSocket | null = null;
  private stopped = false;
  private planned = false;

  constructor(
    readonly id: number,
    startSeq: number,
  ) {
    this.lastSeq = startSeq;
  }

  /** One connection: offset estimate, then balls, until it closes. Resolves on close. */
  private connectOnce(): Promise<number> {
    return new Promise((resolve) => {
      const qs = new URLSearchParams({ matchId: MATCH, since: String(this.lastSeq) });
      const ws = new WebSocket(`${WS_URL}?${qs}`);
      this.ws = ws;
      const pongs: number[] = [];
      // Balls that arrive before the offset is known wait here (receivedAt, ts).
      let offset: number | null = null;
      const pending: Array<[number, number]> = [];
      const record = (receivedAt: number, ts: number) =>
        stats.latencies.push(receivedAt - ts - offset!);

      ws.addEventListener('open', () => {
        for (let i = 0; i < PINGS; i++) {
          setTimeout(() => {
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
          }, i * 200);
        }
      });
      ws.addEventListener('message', (event) => {
        const receivedAt = Date.now();
        const msg = JSON.parse(String(event.data)) as {
          type: string;
          seq?: number;
          ts?: number;
          t?: number;
          serverTs?: number;
        };
        if (msg.type === 'pong' && msg.t !== undefined && msg.serverTs !== undefined) {
          // Client clock minus server clock, assuming the reply took half the round trip.
          pongs.push(msg.t + (receivedAt - msg.t) / 2 - msg.serverTs);
          if (pongs.length === PINGS) {
            offset = median(pongs);
            this.lastOffset = offset;
            stats.offsets.push(offset);
            for (const [r, ts] of pending.splice(0)) record(r, ts);
          }
          return;
        }
        if (msg.type !== 'ball' || msg.seq === undefined || msg.ts === undefined) return;
        if (cutoffSeq !== null && msg.seq > cutoffSeq) return;
        stats.balls++;
        if (msg.seq <= this.lastSeq) {
          stats.duplicates++;
          return;
        }
        if (msg.seq > this.lastSeq + 1) {
          stats.missed += msg.seq - this.lastSeq - 1;
          stats.gaps += msg.seq - this.lastSeq - 1;
        }
        this.lastSeq = msg.seq;
        if (offset === null) pending.push([receivedAt, msg.ts]);
        else record(receivedAt, msg.ts);
      });
      ws.addEventListener('close', (event) => {
        if (offset === null && this.lastOffset !== null) {
          offset = this.lastOffset;
          for (const [r, ts] of pending.splice(0)) record(r, ts);
        }
        // A first connection that closed before any pong: settled with the median at the end.
        orphans.push(...pending.splice(0));
        if (!this.planned && !this.stopped) {
          stats.unplannedCloses.set(event.code, (stats.unplannedCloses.get(event.code) ?? 0) + 1);
        }
        resolve(event.code);
      });
      ws.addEventListener('error', () => undefined);
    });
  }

  /** Stays connected until stop(), reconnecting with `since=lastSeq` on a staggered timer. */
  async run(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    let backoff = 250;
    // Stagger the first planned reconnect so they don't all happen together.
    let nextReconnectIn = RECONNECT_MS > 0 ? (RECONNECT_MS * (this.id + 1)) / CLIENTS : 0;
    while (!this.stopped) {
      this.planned = false;
      if (nextReconnectIn > 0) {
        timer = setTimeout(() => {
          this.planned = true;
          stats.plannedReconnects++;
          this.ws?.close(1000, 'planned reconnect');
        }, nextReconnectIn);
      }
      const opened = Date.now();
      await this.connectOnce();
      clearTimeout(timer);
      if (this.stopped) break;
      if (this.planned) {
        nextReconnectIn = RECONNECT_MS;
        backoff = 250;
      } else {
        // Unplanned close: back off with jitter, as the real client does.
        if (Date.now() - opened > 10_000) backoff = 250;
        await sleep(backoff * (0.5 + Math.random()));
        backoff = Math.min(backoff * 2, 10_000);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    this.ws?.close(1000, 'done');
  }
}

async function main() {
  const startSeq = await headSeq();
  const cpuStart = process.cpuUsage();
  const wallStart = Date.now();
  console.error(
    `→ ${CLIENTS} clients on ${WS_URL} for ${args.minutes} min, starting after seq ${startSeq}`,
  );

  const clients = Array.from({ length: CLIENTS }, (_, i) => new Client(i, startSeq));
  const runs: Array<Promise<void>> = [];
  for (const c of clients) {
    runs.push(c.run());
    await sleep(1000 / RAMP_PER_S);
  }

  const progress = setInterval(() => {
    const sorted = [...stats.latencies].sort((a, b) => a - b);
    console.error(
      `  ${Math.round((Date.now() - wallStart) / 1000)} s: ${stats.balls} balls, ` +
        `p99 ${percentile(sorted, 99).toFixed(0)} ms, missed ${stats.missed}, dup ${stats.duplicates}`,
    );
  }, 30_000);
  await sleep(DURATION_MS);
  clearInterval(progress);

  // Let every client catch up to the newest ball any client saw, so a ball still in flight at
  // the end isn't counted as missed, then count what is still missing as missed.
  const endSeq = Math.max(...clients.map((c) => c.lastSeq));
  cutoffSeq = endSeq;
  // 15 s: a client whose connection just dropped may be in its reconnect back-off.
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && clients.some((c) => c.lastSeq < endSeq)) await sleep(100);
  for (const c of clients) {
    if (c.lastSeq < endSeq) {
      stats.missed += endSeq - c.lastSeq;
      stats.behindAtEnd++;
    }
    c.stop();
  }
  await Promise.all(runs);

  const fallbackOffset = median(stats.offsets);
  for (const [r, ts] of orphans) stats.latencies.push(r - ts - fallbackOffset);

  const wallMs = Date.now() - wallStart;
  const cpu = process.cpuUsage(cpuStart);
  const cpuPct = ((cpu.user + cpu.system) / 1000 / wallMs) * 100;
  const sorted = [...stats.latencies].sort((a, b) => a - b);
  const p = (q: number) => `${percentile(sorted, q).toFixed(0)} ms`;
  const expected = (endSeq - startSeq) * CLIENTS;
  const pass = stats.missed === 0 && stats.duplicates === 0 && percentile(sorted, 99) < P99_BAR;
  const closes =
    [...stats.unplannedCloses].map(([code, n]) => `${code} × ${n}`).join(', ') || 'none';
  const machine = `${os.cpus()[0]?.model ?? os.arch()}, ${os.cpus().length} cores, ${os.platform()} ${os.release()}`;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const report = `# WebSocket load: ${CLIENTS} clients

| | |
|---|---|
| Result | **${pass ? 'PASS' : 'FAIL'}** (0 missed, 0 duplicates, p99 < ${P99_BAR} ms) |
| Target | \`${WS_URL}\`, match \`${MATCH}\` |
| When | ${new Date(wallStart).toISOString()} |
| Duration | ${(wallMs / 60_000).toFixed(1)} min |
| Client machine | ${machine} |
| Where | ${args.where ?? `not given (time zone ${tz})`} |
| Planned reconnect every | ${RECONNECT_MS ? `${RECONNECT_MS / 1000} s per client, staggered` : 'off'} |

| Clients | p50 | p95 | p99 | max | Missed | Duplicates |
|---|---|---|---|---|---|---|
| ${CLIENTS} | ${p(50)} | ${p(95)} | ${p(99)} | ${p(100)} | ${stats.missed} | ${stats.duplicates} |

| Detail | Value |
|---|---|
| Balls bowled during the run | ${endSeq - startSeq} (seq ${startSeq + 1}–${endSeq}) |
| Ball messages received | ${stats.balls} (expected ${expected}) |
| Missed: skipped mid-stream / clients still reconnecting at the end | ${stats.gaps} / ${stats.behindAtEnd} |
| Latency samples | ${sorted.length} |
| Planned reconnects (\`since=lastSeq\`) | ${stats.plannedReconnects} |
| Unplanned closes and refused connects (code × count) | ${closes} |
| Clock offset, client − server (median) | ${median(stats.offsets).toFixed(0)} ms |
| Load-script CPU | ${cpuPct.toFixed(1)}% of one core |

Latency is \`receivedAt − ts − offset\`: \`ts\` is stamped by the server as it sends, and the offset
is each connection's median of ${PINGS} ping/pong estimates (PRD §14).
`;
  console.log(report);
  if (args.out) writeFileSync(args.out, report);
  process.exit(pass ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(2);
});
