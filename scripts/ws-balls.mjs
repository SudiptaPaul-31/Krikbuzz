// Waits for N consecutive live balls on a WebSocket URL; exit 1 if they don't come in time.
//   node scripts/ws-balls.mjs ws://localhost:8080/ws 3 [timeoutSeconds]
// Plain JavaScript on Node 22's built-in WebSocket, so CI can run it without installing anything
// (the docker compose job in .github/workflows/ci.yml).
const [base, countArg = '3', timeoutArg = '30'] = process.argv.slice(2);
if (!base) {
  console.error('usage: node scripts/ws-balls.mjs ws://host/ws [count] [timeoutSeconds]');
  process.exit(2);
}
const count = Number(countArg);
const seqs = [];
let opened = false;
const ws = new WebSocket(`${base}?matchId=demo&types=ball`);
const timer = setTimeout(
  () => {
    console.error(
      opened
        ? `only ${seqs.length} of ${count} balls in ${timeoutArg} s: ${seqs.join(', ')}`
        : `no connection to ${base} in ${timeoutArg} s`,
    );
    process.exit(1);
  },
  Number(timeoutArg) * 1000,
);
ws.onopen = () => {
  opened = true;
};
ws.onerror = () => {
  console.error(`could not connect to ${base}`);
  process.exit(1);
};
ws.onmessage = (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.type !== 'ball') return;
  if (seqs.length && msg.seq !== seqs.at(-1) + 1) {
    console.error(`gap: ${seqs.at(-1)} → ${msg.seq}`);
    process.exit(1);
  }
  seqs.push(msg.seq);
  if (seqs.length >= count) {
    clearTimeout(timer);
    console.log(`balls ${seqs.join(', ')} through ${base}`);
    ws.close();
    process.exit(0);
  }
};
