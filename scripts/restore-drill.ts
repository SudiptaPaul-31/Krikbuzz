// Restore drill (DATABASE.md §9.4): dump a database, restore it into a scratch database, run the
// ledger check, boot one instance against the copy and watch it bowl on, then check again.
//
//   pnpm restore:drill -- --source "$DATABASE_URL" --admin postgres://postgres@localhost:5432/postgres \
//     --redis redis://localhost:6379/9
//
// --source  database to back up (read-only use: pg_dump)
// --dump    or an existing `pg_dump -Fc` file, e.g. one taken inside the host (no public DB port)
// --admin   a superuser URL on the server that receives the scratch copy (it creates and drops it)
// --redis   a Redis for the booted instance; give a spare DB number so it can't touch a live one
// --port    for the booted instance (default 3190); --keep leaves the scratch database in place.
// Needs pg_dump, pg_restore and psql (PG_BIN to point at them) and a built server (`pnpm build`).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  args: process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--')),
  options: {
    source: { type: 'string' },
    dump: { type: 'string' },
    admin: { type: 'string' },
    redis: { type: 'string' },
    port: { type: 'string', default: '3190' },
    keep: { type: 'boolean', default: false },
  },
});
if ((!args.source && !args.dump) || !args.admin || !args.redis) {
  console.error(
    'usage: restore-drill (--source URL | --dump FILE) --admin SUPERUSER_URL --redis URL [--port 3190]',
  );
  process.exit(2);
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const bin = (name: string) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name);
const step = (msg: string) => console.error(`→ ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function run(cmd: string, argv: string[]): string {
  const r = spawnSync(bin(cmd), argv, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const timed = <T>(f: () => T): [T, number] => {
  const t = Date.now();
  return [f(), Date.now() - t];
};
const ledgerProblems = (url: string) =>
  run('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-At',
    '-f',
    path.join(ROOT, 'scripts/ledger-check.sql'),
  ])
    .split('\n')
    .filter(Boolean);
const lastSeq = (url: string) =>
  Number(run('psql', [url, '-At', '-c', 'SELECT coalesce(max(seq), 0) FROM balls']));

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), 'krikbuzz-drill-'));
  const dump = args.dump ?? path.join(dir, 'backup.dump');
  const name = `krikbuzz_drill_${Date.now()}`;
  const scratch = new URL(args.admin!);
  scratch.pathname = `/${name}`;
  const scratchUrl = scratch.toString();
  const report: Array<[string, string]> = [];
  let server: ReturnType<typeof spawn> | undefined;
  let ok = false;

  try {
    if (args.dump) {
      report.push(['Dump', `${(statSync(dump).size / 1e6).toFixed(1)} MB, taken beforehand`]);
    } else {
      step('dumping the source database');
      const [, dumpMs] = timed(() =>
        run('pg_dump', ['--format=custom', '--file', dump, args.source!]),
      );
      report.push([
        'Dump',
        `${(statSync(dump).size / 1e6).toFixed(1)} MB in ${(dumpMs / 1000).toFixed(1)} s`,
      ]);
    }

    step(`restoring into ${name}`);
    run('psql', [args.admin!, '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${name}`]);
    const [, restoreMs] = timed(() =>
      run('pg_restore', ['--no-owner', '--no-privileges', '--dbname', scratchUrl, dump]),
    );
    const restoredSeq = lastSeq(scratchUrl);
    report.push(['Restore', `${(restoreMs / 1000).toFixed(1)} s; newest ball seq ${restoredSeq}`]);

    step('ledger check on the restored copy');
    const before = ledgerProblems(scratchUrl);
    report.push(['Ledger check after restore', before.length ? before.join('; ') : 'clean']);
    if (before.length) throw new Error('ledger check failed on the restored copy');

    step(`booting one instance on :${args.port} against the copy`);
    const started = Date.now();
    server = spawn(process.execPath, [path.join(ROOT, 'apps/server/dist/main.js')], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: args.port,
        INSTANCE_ID: 'restore-drill',
        PUBLIC_ORIGIN: `http://localhost:${args.port}`,
        DATABASE_URL: scratchUrl,
        DATABASE_AI_RO_URL: scratchUrl,
        DATABASE_LEADER_URL: scratchUrl,
        REDIS_URL: args.redis,
        JWT_SECRET: `restore-drill-${crypto.randomUUID()}`,
        AI_ENABLED: 'false',
        BALL_INTERVAL_MS: '1000',
        LOG_LEVEL: 'warn',
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const base = `http://localhost:${args.port}`;
    let healthy = false;
    for (let i = 0; i < 60 && !healthy; i++) {
      await sleep(500);
      healthy = await fetch(`${base}/api/health`).then(
        (r) => r.ok,
        () => false,
      );
    }
    if (!healthy) throw new Error('the instance did not become healthy within 30 s');
    report.push(['Instance healthy after', `${((Date.now() - started) / 1000).toFixed(1)} s`]);

    // It takes over the restored match and keeps bowling from where the backup stopped.
    let head = restoredSeq;
    for (let i = 0; i < 40 && head < restoredSeq + 3; i++) {
      await sleep(500);
      const res = await fetch(`${base}/api/matches/demo`);
      if (res.ok) head = ((await res.json()) as { state: { lastSeq: number } }).state.lastSeq;
    }
    if (head < restoredSeq + 3) throw new Error(`no new balls on the copy (head ${head})`);
    report.push(['Bowling on the copy', `seq ${restoredSeq} → ${head}`]);

    server.kill('SIGTERM');
    await new Promise((r) => server!.once('exit', r));
    server = undefined;
    const after = ledgerProblems(scratchUrl);
    report.push(['Ledger check after new balls', after.length ? after.join('; ') : 'clean']);
    ok = after.length === 0;
  } catch (err) {
    report.push(['Error', err instanceof Error ? err.message : String(err)]);
  } finally {
    server?.kill('SIGKILL');
    if (!args.keep) {
      spawnSync(bin('psql'), [args.admin!, '-c', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`]);
    }
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(`# Restore drill: ${ok ? 'PASS' : 'FAIL'}\n`);
  console.log(`| Step | Result |\n|---|---|`);
  for (const [k, v] of report) console.log(`| ${k} | ${v} |`);
  console.log(
    `\nRun ${new Date().toISOString()}${args.keep ? `; scratch database kept: ${name}` : ''}.`,
  );
  process.exit(ok ? 0 : 1);
}

void main();
