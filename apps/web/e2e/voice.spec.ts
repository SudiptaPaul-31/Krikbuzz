// Voice Ask (FEATURES F18): the mic appears only where the browser can listen; a spoken question
// is asked and its answer read aloud. The browser's speech APIs are replaced by fakes (no
// microphone in CI); the Ask request and answer are real.
import { expect, test } from '@playwright/test';
import { isLocal, signInFan } from './helpers';

test('no mic button where speech recognition is missing', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await page.addInitScript(() => {
    delete (window as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  });
  await signInFan(page);
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Ask' }).click();
  await expect(page.getByRole('textbox', { name: 'Ask about this match' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask by voice' })).toHaveCount(0);
});

test('a spoken question is asked and its answer read aloud', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & { __spoken: string[]; __lang: string };
    w.__spoken = [];
    class FakeRecognition {
      lang = '';
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      start() {
        w.__lang = this.lang;
        setTimeout(() => {
          this.onresult?.({ results: { 0: { 0: { transcript: 'Who is the top scorer?' } } } });
          this.onend?.();
        }, 300);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    w.webkitSpeechRecognition = FakeRecognition;
    w.SpeechRecognition = FakeRecognition;
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak: (u: { text: string }) => w.__spoken.push(u.text), cancel: () => undefined },
    });
  });
  await signInFan(page);
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Ask' }).click();
  await page.getByRole('button', { name: 'Ask by voice' }).click();
  await expect(page.getByText('Listening…')).toBeVisible();
  const answer = page.getByRole('article').filter({ hasText: 'Who is the top scorer?' });
  await expect(answer).toBeVisible({ timeout: 15_000 });
  const text = (await answer.locator('p').first().innerText()).trim();
  expect(text.length).toBeGreaterThan(0);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken))
    .toEqual([text]);
  expect(await page.evaluate(() => (window as unknown as { __lang: string }).__lang)).toBe('en-IN');
});
