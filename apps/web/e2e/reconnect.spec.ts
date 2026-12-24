// Reconnect (TESTING §6.8): the match socket drops for 10 s → reconnects → "Caught up N balls" →
// no gap in the feed. Chromium's offline mode doesn't cut an open WebSocket, so the test routes the
// socket through Playwright: it closes the live one and refuses new ones while "down".
import { expect, test, type WebSocketRoute } from '@playwright/test';
import { expectNoAxeViolations, feedSeqs } from './helpers';

test('socket down for 10 s, then caught up with no missing balls', async ({ page }) => {
  test.setTimeout(60_000);
  let down = false;
  const open: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
    if (down) {
      void ws.close({ code: 1001, reason: 'test outage' });
      return;
    }
    ws.connectToServer();
    open.push(ws);
  });

  await page.goto('/match/demo');
  await expect
    .poll(async () => (await feedSeqs(page)).length, { timeout: 15_000 })
    .toBeGreaterThan(2);
  const before = Math.max(...(await feedSeqs(page)));

  down = true;
  for (const ws of open.splice(0)) await ws.close({ code: 1001, reason: 'test outage' });
  await expect(page.getByText(/^Reconnecting/i).first()).toBeVisible({ timeout: 10_000 });
  // The pill sits on the team colour: its text must still pass contrast there.
  await expectNoAxeViolations(page, 'match page while reconnecting');
  await page.waitForTimeout(10_000); // the gap being tested: balls keep coming on the server
  down = false;

  await expect(page.getByText(/Caught up \d+ balls?/)).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => Math.max(...(await feedSeqs(page))), { timeout: 15_000 })
    .toBeGreaterThan(before);

  // Every seq from before the outage to the newest is in the feed, once.
  const seqs = (await feedSeqs(page)).filter((s) => s >= before);
  const sorted = [...seqs].sort((a, b) => a - b);
  expect(new Set(seqs).size).toBe(seqs.length);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBe(1);
});
