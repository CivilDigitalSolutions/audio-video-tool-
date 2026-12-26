import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { idle, mockWhisper, openFile, position, transcribe, watchErrors, watchRequests } from './helpers';

test.use({ serviceWorkers: 'block' });

test('finds speech, transcribes, plays from a line, edits, exports, saves and deletes', async ({ page, context, baseURL }) => {
  await mockWhisper(context);
  const errors = watchErrors(page);
  const requests = watchRequests(context);
  page.on('dialog', () => errors.push('markup in a transcript was run'));

  await page.goto('./');
  await openFile(page, 'speech-minute.mp3');
  await expect(page.getByTestId('speech-summary')).toContainText(/of speech, \d+% of the recording/);
  const share = Number((await page.getByTestId('speech-summary').textContent())!.match(/(\d+)%/)![1]);
  // The clip is one minute long with three 11-second passages, which include short pauses.
  expect(share).toBeGreaterThan(35);
  expect(share).toBeLessThan(62);

  await transcribe(page);
  await idle(page);
  const lines = page.getByRole('list', { name: 'Transcript lines' }).getByRole('listitem');
  expect(await lines.count()).toBeGreaterThanOrEqual(3);
  await expect(lines.first()).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.getByText('English (detected automatically)')).toBeVisible();

  // The stand-in is unsure of its second line.
  await expect(lines.first()).toContainText('92% confident');
  await expect(lines.nth(1)).toContainText('Check: Whisper was unsure');
  await expect(page.getByRole('row', { name: /^Transcript/ })).toContainText(/1 to check first.*41%/);
  await expect(page.getByRole('row', { name: /^Speech detection/ })).toContainText(/\d+%/);
  const total = await lines.count();
  await page.getByLabel(/Show only the lines to check first/).check();
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText('Test line 2');
  await page.getByLabel(/Show only the lines to check first/).uncheck();
  await expect(lines).toHaveCount(total);

  // Passages start at 5, 26 and 47 seconds. Every line must fall inside one of them.
  for (const text of await lines.locator('.time').allTextContents()) {
    const seconds = Number(text.split(':')[0]) * 60 + Number(text.split(':')[1]);
    expect([5, 26, 47].some((start) => seconds >= start - 1 && seconds <= start + 11), text).toBe(true);
  }

  const last = lines.last().locator('.time');
  const [minutes, seconds] = (await last.textContent())!.split(':').map(Number);
  await last.click();
  await expect.poll(() => position(page)).toBeGreaterThanOrEqual(minutes! * 60 + seconds!);
  expect(await position(page)).toBeLessThan(minutes! * 60 + seconds! + 3);

  await lines.first().getByRole('button', { name: /^Edit/ }).click();
  await page.getByRole('textbox').fill('Corrected, by hand');
  await page.getByRole('button', { name: 'Save line' }).click();
  await expect(lines.first()).toContainText('Corrected, by hand');

  const download = async (name: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click()]);
    return { name: file.suggestedFilename(), body: await readFile(await file.path()) };
  };
  const srt = await download('SRT subtitles');
  expect(srt.name).toBe('speech-minute.srt');
  expect(srt.body.toString()).toMatch(/^1\n00:00:0\d,\d{3} --> 00:00:\d\d,\d{3}\nCorrected, by hand\n/);
  expect((await download('VTT subtitles')).body.toString()).toMatch(/^WEBVTT\n\n/);
  expect((await download('Text')).body.toString()).toContain('Corrected, by hand');
  expect(JSON.parse((await download('JSON')).body.toString()).segments[0]).toMatchObject({ text: 'Corrected, by hand', edited: true });
  expect((await download('CSV')).body.toString()).toContain('"Corrected, by hand"');
  const xlsx = await download('Excel');
  expect(xlsx.name).toBe('speech-minute.xlsx');
  expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');
  const pdf = await download('PDF report');
  expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

  await page.getByRole('button', { name: 'Save results on this device' }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await page.reload();
  const saved = page.getByRole('list', { name: 'Saved results' });
  await saved.getByRole('button', { name: /speech-minute/ }).first().click();
  await expect(page.getByText('Corrected, by hand')).toBeVisible();

  // Results reopen without the recording, which can be added back.
  await page.getByLabel('Original file').setInputFiles('tests/fixtures/speech.wav');
  await expect(page.getByRole('alert')).toContainText('Choose the original file');
  await page.getByLabel('Original file').setInputFiles('tests/fixtures/speech-minute.mp3');
  await last.click();
  await expect.poll(() => position(page)).toBeGreaterThan(5);

  await page.getByRole('button', { name: 'Delete all saved data' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete all' }).click();
  await expect(page.getByText('No saved results.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('No saved results.')).toBeVisible();

  requests.check((url) => url.origin === new URL(baseURL!).origin);
  expect(errors).toEqual([]);
});

test('cancelling stops the worker and keeps finished lines', async ({ page, context }) => {
  await mockWhisper(context, { delay: 1500 });
  await page.goto('./');
  await openFile(page, 'speech-minute.mp3');
  await idle(page);
  await transcribe(page);
  const lines = page.getByRole('list', { name: 'Transcript lines' }).getByRole('listitem');
  await expect(lines).toHaveCount(1);
  expect(page.workers().length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await idle(page);
  await expect(page.getByText('Cancelled.')).toBeVisible();
  await expect.poll(() => page.workers().length).toBe(0);
  await page.waitForTimeout(2000);
  await expect(lines).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Transcribe again' })).toBeEnabled();
});

test('a busy download site gives a clear message', async ({ page, context }) => {
  await context.route(/^https:\/\/huggingface\.co\//, (route) => route.fulfill({ status: 429, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));
  await page.goto('./');
  await openFile(page, 'speech.wav');
  await idle(page);
  await transcribe(page);
  await expect(page.getByRole('alert')).toContainText('Hugging Face is too busy to send the speech model. Wait a few minutes');
});

test('a silent file says so and does not offer transcription', async ({ page }) => {
  await page.goto('./');
  await openFile(page, 'silence.wav');
  await expect(page.getByText('No speech was found, so there is nothing to transcribe.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Transcribe', exact: true })).toHaveCount(0);
});

test('music alone is not treated as speech', async ({ page }) => {
  await page.goto('./');
  await openFile(page, 'music.ogg');
  await expect(page.getByTestId('speech-summary')).toHaveText('No speech found.');
});

test('a file that is not media gives a clear message', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Audio or video file').setInputFiles({ name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('this is not audio'.repeat(50)) });
  await expect(page.getByRole('alert')).toContainText('not supported, or the file is damaged');
  await page.getByLabel('Audio or video file').setInputFiles({ name: 'empty.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(0) });
  await expect(page.getByRole('alert')).toContainText('This file is empty');
});

test('the timeline works from the keyboard', async ({ page }) => {
  await page.goto('./');
  await openFile(page, 'speech.wav');
  await idle(page);
  await page.getByRole('slider', { name: 'Playback position' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => position(page)).toBeCloseTo(5, 0);
  await page.keyboard.press('Home');
  await expect.poll(() => position(page)).toBe(0);
});

test('first page load downloads no engine or model', async ({ page, context }) => {
  const requests = watchRequests(context);
  await page.goto('./', { waitUntil: 'networkidle' });
  expect(requests.seen.filter((r) => /engines\/|\.worker-|\.onnx|\.wasm|huggingface/.test(r.url()))).toEqual([]);
});
