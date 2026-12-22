// Two-instance failover check (PLAN Day 5 gate; ARCHITECTURE §3.3, §7.3, §18.3; TESTING §6.4).
//
//   pnpm build && pnpm test:failover
//
// Starts two instances of the built server (apps/server/dist/main.js) on one Postgres and one
// Redis, follows the ball feed on each with `types=ball`, and checks, in order:
//   1. both instances deliver the same balls, with no gap or duplicate;
//   2. the leader killed with SIGKILL (a crash): the other instance takes the lock and bowls on,
//      with no gap, and a client of the dead instance resumes on the survivor with `since`;
//   3. the leader stopped with SIGTERM (a deploy): it hands over at once;
//   4. Redis cut off: the match carries on through the Postgres advisory lock, and both instances
//      still deliver every ball by polling Postgres;
//   5. Redis back: the lock moves back to Redis and the feed stays continuous.
//
// The instances reach Redis through a TCP proxy owned by this script, so "Redis down" is the
// proxy refusing connections; the real Redis is never touched. Everything else comes from the
// environment, as for `pnpm start` (DATABASE_URL, REDIS_URL, JWT_SECRET, …). The exit code is 1
// when any check fails. Uses only Node 22 built-ins (WebSocket, net, child_process).
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    ports: { type: 'string', default: '3201,3202' },
    match: { type: 'string', default: 'demo' },
    interval: { type: 'string', default: '1000' },
    balls: { type: 'string', default: '6' },
    // The Day 5 gate: a crashed leader's 8 s lock expires, then one election round (1 s) and one
    // ball interval: the next ball within 10 s.
    'crash-bar': { type: 'string', default: '10' },
    'handover-bar': { type: 'string', default: '4' },
  },
});

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MATCH = args.match!;
const INTERVAL_MS = Number(args.interval);
const BALLS = Number(args.balls);
const CRASH_BAR_MS = Number(args['crash-bar']) * 1000;
const HANDOVER_BAR_MS = Number(args['handover-bar']) * 1000;
const [PORT_A, PORT_B] = args.ports!.split(',').map(Number) as [number, number];

const redisUrl = process.env.REDIS_URL;
if (!redisUrl || !redisUrl.startsWith('redis://')) {
  console.error(
    'failover: set REDIS_URL to a redis:// URL (the instances reach it through a proxy)',
  );
  process.exit(2);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function until(what: string, cond: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out after ${secs(timeoutMs)}: ${what}`);
    await sleep(50);
  }
}

// ---------------------------------------------------------------- Redis proxy

function createRedisProxy(target: URL) {
  const sockets = new Set<net.Socket>();
  let server: net.Server | null = null;
  let port = 0;

  return {
    async open(): Promise<void> {
      server = net.createServer((client) => {
        const upstream = net.connect(Number(target.port || 6379), target.hostname);
        sockets.add(client);
        sockets.add(upstream);
        const done = () => {
          client.destroy();
          upstream.destroy();
          sockets.delete(client);
          sockets.delete(upstream);
        };
        client.on('error', done).on('close', done);
        upstream.on('error', done).on('close', done);
        client.pipe(upstream).pipe(client);
      });
      // Reopens on the same port, so the instances' REDIS_URL stays valid.
      await new Promise<void>((resolve) => server!.listen(port, '127.0.0.1', resolve));
      port = (server.address() as net.AddressInfo).port;
    },
    /** Redis "goes down": open connections drop and new ones are refused. */
    async cut(): Promise<void> {
      const s = server;
      server = null;
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    },
    /** The instances' REDIS_URL: same credentials and options, the proxy's address. */
    url(): string {
      const u = new URL(target.href);
      u.hostname = '127.0.0.1';
      u.port = String(port);
      return u.toString();
    },
  };
}

// ---------------------------------------------------------------- instances

interface Instance {
  name: string;
  port: number;
  child: ChildProcess;
  leader: boolean;
  mode: string | null;
  epoch: number | null;
  healthy: boolean;
  exited: boolean;
  log: string[];
}

function startInstance(name: string, port: number, redis: string): Instance {
  const child = spawn(process.execPath, ['apps/server/dist/main.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      PUBLIC_ORIGIN: `http://localhost:${port}`,
      INSTANCE_ID: name,
      REDIS_URL: redis,
      BALL_INTERVAL_MS: String(INTERVAL_MS),
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const inst: Instance = {
    name,
    port,
    child,
    leader: false,
    mode: null,
    epoch: null,
    healthy: false,
    exited: false,
    log: [],
  };
  let buffer = '';
  const onData = (chunk: Buffer) => {
    buffer += chunk.toString();
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      inst.log.push(line);
      if (inst.log.length > 60) inst.log.shift();
      try {
        const entry = JSON.parse(line) as { msg?: string; mode?: string; epoch?: number };
        if (entry.msg === 'became simulator leader') {
          inst.leader = true;
          inst.mode = entry.mode ?? null;
          inst.epoch = entry.epoch ?? null;
        } else if (entry.msg === 'stopped being simulator leader') {
          inst.leader = false;
          inst.mode = null;
        } else if (entry.msg === 'redis is back; leader lock moved from Postgres to Redis') {
          inst.mode = 'redis';
        }
      } catch {
        // not a log line (a Next.js notice); kept in the tail for failure output
      }
    }
  };
  child.stdout!.on('data', onData);
  child.stderr!.on('data', onData);
  child.on('exit', () => {
    inst.exited = true;
    inst.leader = false;
  });
  return inst;
}

async function waitHealthy(inst: Instance): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (inst.exited) throw new Error(`${inst.name} exited while starting`);
    try {
      const res = await fetch(`http://127.0.0.1:${inst.port}/api/health`);
      if (res.ok) {
        inst.healthy = true;
        return;
      }
    } catch {
      // not listening yet
    }
    await sleep(250);
  }
  throw new Error(`${inst.name} not healthy after 60 s`);
}

async function stopInstance(inst: Instance, signal: NodeJS.Signals): Promise<void> {
  if (inst.exited) return;
  const gone = new Promise<void>((resolve) => inst.child.once('exit', () => resolve()));
  inst.child.kill(signal);
  await Promise.race([gone, sleep(15_000)]);
  if (!inst.exited) inst.child.kill('SIGKILL');
}

// ---------------------------------------------------------------- followers

interface Follower {
  name: string;
  seqs: number[];
  at: number[];
  closed: boolean;
  close(): void;
}

async function follow(inst: Instance, since?: number): Promise<Follower> {
  const query = `matchId=${MATCH}&types=ball${since === undefined ? '' : `&since=${since}`}`;
  const ws = new WebSocket(`ws://127.0.0.1:${inst.port}/ws?${query}`);
  const f: Follower = {
    name: inst.name,
    seqs: [],
    at: [],
    closed: false,
    close: () => ws.close(),
  };
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as { type?: string; seq?: number };
    if (msg.type === 'ball' && typeof msg.seq === 'number') {
      f.seqs.push(msg.seq);
      f.at.push(Date.now());
    }
  };
  ws.onclose = () => {
    f.closed = true;
  };
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error(`websocket to ${inst.name} failed`));
  });
  return f;
}

const last = (f: Follower) => f.seqs.at(-1) ?? -1;

/** Places where a follower's seqs are not each the previous + 1. */
function breaks(f: Follower): string[] {
  const out: string[] = [];
  for (let i = 1; i < f.seqs.length; i++) {
    if (f.seqs[i] !== f.seqs[i - 1]! + 1) out.push(`${f.seqs[i - 1]} → ${f.seqs[i]}`);
  }
  return out;
}

/** The longest wait between two balls a follower received, from `from` (ms epoch) on. */
function longestPause(f: Follower, from: number): number {
  let longest = 0;
  let prev = from;
  for (const t of f.at) {
    if (t < from) continue;
    longest = Math.max(longest, t - prev);
    prev = t;
  }
  return longest;
}

// ---------------------------------------------------------------- run

const results: { ok: boolean; line: string }[] = [];
function check(ok: boolean, line: string): void {
  results.push({ ok, line });
  console.log(`${ok ? '✓' : '✗'} ${line}`);
}
function continuous(f: Follower, label: string): boolean {
  const b = breaks(f);
  if (b.length) console.log(`  ${label}: not continuous at ${b.slice(0, 5).join(', ')}`);
  return b.length === 0;
}

const proxy = createRedisProxy(new URL(redisUrl));
const instances: Instance[] = [];
const followers: Follower[] = [];

async function main(): Promise<void> {
  await proxy.open();
  const redis = proxy.url();
  console.log(
    `Two instances on :${PORT_A} and :${PORT_B}, one ball every ${INTERVAL_MS} ms, match ${MATCH}`,
  );

  // 1. Same balls on both.
  const a = startInstance('app-a', PORT_A, redis);
  const b = startInstance('app-b', PORT_B, redis);
  instances.push(a, b);
  await Promise.all([waitHealthy(a), waitHealthy(b)]);
  await until('a leader', () => a.leader || b.leader, 20_000);
  const fa = await follow(a);
  const fb = await follow(b);
  followers.push(fa, fb);
  await until(
    `${BALLS} balls on both`,
    () => fa.seqs.length >= BALLS && fb.seqs.length >= BALLS,
    BALLS * INTERVAL_MS * 3 + 15_000,
  );
  const lo = Math.max(fa.seqs[0]!, fb.seqs[0]!);
  const hi = Math.min(last(fa), last(fb));
  const win = (f: Follower) => f.seqs.filter((s) => s >= lo && s <= hi).join(',');
  check(
    continuous(fa, 'app-a') && continuous(fb, 'app-b') && win(fa) === win(fb) && hi - lo >= 2,
    `same balls on both instances: seq ${lo}–${hi} (${hi - lo + 1} balls), no gap or duplicate`,
  );

  // 2. Leader crash (SIGKILL): the survivor takes over once the Redis lock expires.
  let leader = a.leader ? a : b;
  let survivor = leader === a ? b : a;
  const onSurvivor = leader === a ? fb : fa;
  const onLeader = leader === a ? fa : fb;
  await until('a fresh ball', () => onSurvivor.at.length > 0, 10_000);
  const beforeKill = last(onSurvivor);
  const killedAt = Date.now();
  await stopInstance(leader, 'SIGKILL');
  await until(
    'a ball after the crash',
    () => last(onSurvivor) > beforeKill && onSurvivor.at.at(-1)! > killedAt,
    CRASH_BAR_MS + 20_000,
  );
  const crashResume = onSurvivor.at.find(
    (t, i) => t > killedAt && onSurvivor.seqs[i]! > beforeKill,
  )!;
  await until('3 more balls', () => last(onSurvivor) >= beforeKill + 3, 10 * INTERVAL_MS + 5_000);
  const resumed = await follow(survivor, last(onLeader));
  followers.push(resumed);
  await until('the resumed client to catch up', () => last(resumed) >= last(onSurvivor), 5_000);
  check(
    survivor.leader &&
      crashResume - killedAt <= CRASH_BAR_MS &&
      continuous(onSurvivor, survivor.name) &&
      continuous(resumed, 'resumed client') &&
      resumed.seqs[0] === last(onLeader) + 1,
    `leader ${leader.name} killed (SIGKILL): ${survivor.name} took over (epoch ${survivor.epoch}) and bowled the next ball after ${secs(crashResume - killedAt)} (bar ${secs(CRASH_BAR_MS)}); no gap; a client of ${leader.name} resumed on ${survivor.name} from seq ${last(onLeader) + 1}`,
  );

  // Bring the crashed instance back, so there are two again.
  const restarted = startInstance(leader.name, leader.port, redis);
  instances.push(restarted);
  await waitHealthy(restarted);

  // 3. Graceful stop (SIGTERM, as in a deploy): the leader releases the lock on the way out.
  leader = survivor;
  survivor = restarted;
  const onRestarted = await follow(restarted);
  followers.push(onRestarted);
  await until('a ball on the restarted instance', () => onRestarted.seqs.length >= 2, 10_000);
  const beforeStop = last(onRestarted);
  const stoppedAt = Date.now();
  await stopInstance(leader, 'SIGTERM');
  await until(
    'a ball after the handover',
    () => last(onRestarted) > beforeStop && onRestarted.at.at(-1)! > stoppedAt,
    HANDOVER_BAR_MS + 20_000,
  );
  const handover = onRestarted.at.find(
    (t, i) => t > stoppedAt && onRestarted.seqs[i]! > beforeStop,
  )!;
  check(
    survivor.leader &&
      handover - stoppedAt <= HANDOVER_BAR_MS &&
      continuous(onRestarted, survivor.name),
    `leader ${leader.name} stopped (SIGTERM): ${survivor.name} bowled the next ball after ${secs(handover - stoppedAt)} (bar ${secs(HANDOVER_BAR_MS)}); no gap`,
  );
  const back = startInstance(leader.name, leader.port, redis);
  instances.push(back);
  await waitHealthy(back);

  // 4. Redis down: Postgres advisory lock for the leader, Postgres polling for the feed.
  const f1 = onRestarted;
  const f2 = await follow(back);
  followers.push(f2);
  await until('balls on both before the cut', () => f2.seqs.length >= 2, 10_000);
  const atCut = Math.max(last(f1), last(f2));
  const cutAt = Date.now();
  await proxy.cut();
  const both = [survivor, back];
  await until(
    'an advisory-lock leader',
    () => both.some((i) => i.leader && i.mode === 'advisory'),
    30_000,
  );
  const advisoryLeader = both.find((i) => i.leader)!;
  const target = Math.max(last(f1), last(f2)) + BALLS;
  await until(
    `${BALLS} balls on both without Redis`,
    () => last(f1) >= target && last(f2) >= target,
    BALLS * INTERVAL_MS * 3 + 15_000,
  );
  const lo2 = atCut + 1;
  const hi2 = Math.min(last(f1), last(f2));
  const span = (f: Follower) => f.seqs.filter((s) => s >= lo2 && s <= hi2).join(',');
  const pause = Math.max(longestPause(f1, cutAt), longestPause(f2, cutAt));
  check(
    continuous(f1, survivor.name) && continuous(f2, back.name) && span(f1) === span(f2),
    `Redis cut off: ${advisoryLeader.name} leads on the Postgres advisory lock (epoch ${advisoryLeader.epoch}); both instances delivered seq ${lo2}–${hi2} by polling Postgres, no gap or duplicate; longest pause ${secs(pause)}`,
  );

  // 5. Redis back: the lock returns to Redis and the feed stays continuous.
  await proxy.open();
  await until(
    'the lock back on Redis',
    () => both.some((i) => i.leader && i.mode === 'redis'),
    30_000,
  );
  const target2 = Math.max(last(f1), last(f2)) + BALLS;
  await until(
    `${BALLS} balls on both after Redis returns`,
    () => last(f1) >= target2 && last(f2) >= target2,
    BALLS * INTERVAL_MS * 3 + 15_000,
  );
  const leaders = both.filter((i) => i.leader);
  check(
    leaders.length === 1 && continuous(f1, survivor.name) && continuous(f2, back.name),
    `Redis back: ${leaders.map((i) => i.name).join(', ')} leads on Redis again; both instances continuous through seq ${Math.min(last(f1), last(f2))}`,
  );
}

async function cleanup(): Promise<void> {
  for (const f of followers) f.close();
  await Promise.all(instances.map((i) => stopInstance(i, 'SIGTERM')));
  await proxy.cut();
}

try {
  await main();
} catch (err) {
  check(false, err instanceof Error ? err.message : String(err));
  for (const i of instances) {
    console.log(`\n--- ${i.name} :${i.port} (last log lines)`);
    console.log(i.log.slice(-15).join('\n'));
  }
} finally {
  await cleanup();
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed` : '\nAll failover checks passed');
process.exit(failed ? 1 : 0);
