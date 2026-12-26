// Runs the real Whisper models from the built site: npm run test:model
import { expect, test } from '@playwright/test';
import { openFile, position, transcribe, watchErrors, watchRequests } from './helpers';

for (const model of ['tiny', 'base', 'small']) test(`Whisper ${model} transcribes a one-minute clip in the right places, sends nothing, then works offline`, async ({ page, context, baseURL }) => {
  const errors = watchErrors(page);
  const requests = watchRequests(context);
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await openFile(page, 'speech-minute.mp3');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');
  await page.getByLabel('Accuracy').selectOption(model);
  const started = Date.now();
  await transcribe(page);
  await expect(page.getByTestId('progress')).toHaveCount(0, { timeout: 600_000 });
  console.log(`Transcribed in ${Math.round((Date.now() - started) / 1000)} seconds, including the download (${model})`);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('English (detected automatically)')).toBeVisible();
  const scores = await page.getByRole('row', { name: /^Transcript/ }).textContent();
  console.log(`${model}: ${scores}`);
  // Every line must have been matched to its score, on a clear recording Whisper knows well.
  const lineCount = await page.getByRole('list', { name: 'Transcript lines' }).getByRole('listitem').count();
  await expect(page.getByText(/\d+% confident/)).toHaveCount(lineCount);

  const lines = page.getByRole('list', { name: 'Transcript lines' }).getByRole('listitem');
  const rows = await lines.locator('button.line').allInnerTexts();
  console.log(rows.join('\n'));
  // "Ask not" is spoken at 3.3 seconds into each passage, and the passages start at 5, 26 and 47.
  const text = rows.join(' ').toLowerCase();
  expect(text.match(/fellow americans/g)).toHaveLength(3);
  // The smaller models sometimes mishear "ask" as "as" or "asked". Small must get every word right.
  const quote = model === 'small' ? /ask not what your country can do for you/g : /as(k|ked)? not what your country can do for you/g;
  expect(text.match(quote)).toHaveLength(3);

  const secondPassage = lines.filter({ hasText: /fellow americans/i }).nth(1);
  await secondPassage.locator('button.line').click();
  await expect.poll(() => position(page)).toBeGreaterThanOrEqual(25);
  expect(await position(page)).toBeLessThan(28.5);

  const origin = new URL(baseURL!).origin;
  requests.check((url) => url.origin === origin);
  const hosts = new Set(requests.seen.map((r) => r.url()).filter((u) => u.startsWith('http')).map((u) => new URL(u).host));
  console.log(`Hosts contacted: ${[...hosts].join(', ')}`);

  await context.setOffline(true);
  await page.reload();
  await openFile(page, 'speech.wav');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');
  await page.getByLabel('Accuracy').selectOption(model);
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  // Waiting for the words, not for progress to clear, which can be true before the work starts.
  await expect(page.getByRole('list', { name: 'Transcript lines' })).toContainText(/country/i, { timeout: 300_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});
