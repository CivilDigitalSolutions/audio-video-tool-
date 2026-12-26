import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fixture, idle, watchErrors, watchRequests } from './helpers';

test.use({ serviceWorkers: 'block' });

const addFiles = (page: Page, ...names: string[]) => page.getByLabel('CCTV files', { exact: true }).setInputFiles(names.map(fixture));

async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
  return readFile(await file.path());
}

test('finds when people appear across files, then plays, exports, saves and reopens', async ({ page, context, baseURL }) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page);
  const requests = watchRequests(context);
  await page.goto('./');
  await addFiles(page, 'video-speech.webm', 'video-no-audio.webm', 'speech.wav');
  const files = page.getByRole('list', { name: 'CCTV files to scan' }).getByRole('listitem');
  await expect(files).toHaveCount(3);
  await expect(files.filter({ hasText: 'speech.wav' })).toContainText('This file has no pictures in it.');
  await page.getByLabel('When video-speech.webm started recording').fill('2026-01-31T23:59:58');

  await page.getByRole('button', { name: 'Find people' }).click();
  await expect(page.getByTestId('sighting-count')).toContainText('found.', { timeout: 120_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(files.filter({ hasText: 'video-' }).filter({ hasText: 'Scanned.' })).toHaveCount(2);

  // The person is on screen for the first six seconds of each file only.
  const sightings = page.getByRole('list', { name: 'Sightings' }).getByRole('listitem');
  await expect(sightings).toHaveCount(2);
  for (const time of await sightings.locator('.time').allTextContents()) expect(time).toMatch(/^0:00 to 0:0[4-6]$/);
  await expect(sightings.filter({ hasText: 'video-speech.webm' })).toContainText('31 Jan 2026, 23:59:58');
  expect(await sightings.first().locator('img').evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBe(480);

  await sightings.last().getByRole('button').first().click();
  await expect(page.getByLabel('Player for video-speech.webm')).toBeVisible();
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);

  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);

  await sightings.first().getByRole('button', { name: /^Remove/ }).click();
  await expect(sightings).toHaveCount(1);
  expect((await download(page, 'CSV')).toString()).toMatch(/Sighting,video-speech\.webm,0:00/);
  const pdf = await download(page, 'PDF report');
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.includes('/DCTDecode')).toBe(true);
  expect((await download(page, 'Excel')).subarray(0, 2).toString()).toBe('PK');

  await page.getByRole('button', { name: 'Save results on this device' }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('list', { name: 'Saved results' }).getByRole('button', { name: /^CCTV: / }).click();
  await expect(sightings).toHaveCount(1);
  await expect(sightings.first().getByRole('button').first()).toBeDisabled();
  await addFiles(page, 'video-speech.webm');
  await expect(sightings.first().getByRole('button').first()).toBeEnabled();
  await expect(files).toHaveCount(3);

  requests.check((url) => url.origin === new URL(baseURL!).origin);
  expect(errors).toEqual([]);
});

test('a cancelled scan keeps its place, and closing asks first', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./');
  await addFiles(page, 'video-speech.webm', 'video-no-audio.webm');
  await page.getByLabel('Check a picture every').selectOption('0.5');
  await page.getByRole('button', { name: 'Find people' }).click();
  await expect(page.getByRole('list', { name: 'Sightings' }).getByRole('listitem').first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Anything found so far has been kept.')).toBeVisible();

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('have not been saved');
  await page.getByRole('button', { name: 'Keep open' }).click();

  await page.getByRole('button', { name: 'Continue scanning' }).click();
  await expect(page.getByTestId('sighting-count')).toContainText('found.', { timeout: 60_000 });
  await expect(page.getByRole('list', { name: 'CCTV files to scan' }).getByText('Scanned.', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Continue scanning' })).toHaveCount(0);
});

test('fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('./');
  await addFiles(page, 'video-no-audio.webm');
  await idle(page);
  await expect(page.getByRole('button', { name: 'Find people' })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
