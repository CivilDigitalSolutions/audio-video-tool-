import { expect, test } from '@playwright/test';
import { idle, openFile, position, watchErrors, watchRequests } from './helpers';

test.use({ serviceWorkers: 'block' });

test('detects faces and objects, reads text, and jumps to a result', async ({ page, context, baseURL }) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page);
  const requests = watchRequests(context);
  await page.goto('./');
  await openFile(page, 'video-speech.webm');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');
  await idle(page);

  for (const name of [/Faces/, /Common objects/, /On-screen text/]) {
    await expect(page.getByRole('checkbox', { name })).not.toBeChecked();
    await page.getByRole('checkbox', { name }).check();
  }
  await page.getByRole('button', { name: 'Check the video' }).click();
  await expect(page.getByTestId('progress')).toBeVisible();
  await expect(page.getByTestId('progress')).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);

  const seen = page.getByRole('list', { name: 'Faces and objects' }).getByRole('listitem');
  await expect(seen.first()).toContainText('1 face');
  await expect(seen.first()).toContainText('person');
  // The face is on screen for the first six seconds only.
  for (const text of await seen.filter({ hasText: 'face' }).locator('.time').allTextContents()) {
    expect(Number(text.split(':')[1])).toBeLessThanOrEqual(6);
  }

  const text = page.getByRole('list', { name: 'On-screen text' }).getByRole('listitem').filter({ hasText: 'Drainage survey due Friday' });
  // The slide does not change, so it is read once.
  await expect(text).toHaveCount(1);
  await text.getByRole('button').click();
  await expect.poll(() => position(page)).toBeGreaterThanOrEqual(6);

  await seen.first().getByRole('button').click();
  await expect(page.locator('.box.face').first()).toBeVisible();

  requests.check((url) => url.origin === new URL(baseURL!).origin);
  expect(errors).toEqual([]);
});

test('a video without sound explains itself and can still be checked', async ({ page }) => {
  await page.goto('./');
  await openFile(page, 'video-no-audio.webm');
  await expect(page.getByText('This file has no audio track.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Transcribe', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /Faces/ }).check();
  await page.getByRole('button', { name: 'Check the video' }).click();
  await expect(page.getByRole('list', { name: 'Faces and objects' })).toBeVisible();
});

test('an audio format the browser cannot decode is named', async ({ page }) => {
  await page.goto('./');
  await openFile(page, 'video-ac3.mp4');
  await expect(page.getByText(/cannot decode the audio in this file \(AC-?3\)/i)).toBeVisible();
  await expect(page.getByText(/Convert it to MP4 or WAV/)).toBeVisible();
});
