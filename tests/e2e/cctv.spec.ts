import { createHash } from 'node:crypto';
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
  test.setTimeout(90_000);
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
  await sightings.first().scrollIntoViewIfNeeded();
  expect(await sightings.first().locator('img').evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBe(640);

  await sightings.last().getByRole('button').first().click();
  await expect(page.getByLabel('Player for video-speech.webm')).toBeVisible();
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);

  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);

  // Each file is fingerprinted, and the code is the same as any other tool would give.
  const sha256 = createHash('sha256').update(await readFile(fixture('video-speech.webm'))).digest('hex');
  await expect(files.filter({ hasText: 'video-speech.webm' })).toContainText(sha256);

  await page.getByLabel('Reviewer’s name').fill('Test Reviewer');
  await sightings.first().getByRole('button', { name: 'False alarm' }).click();
  await sightings.last().getByRole('button', { name: 'Relevant', exact: true }).click();
  await sightings.last().getByLabel('Note').fill('By the <b>door</b>');
  await sightings.last().getByLabel('Note').press('Enter');
  await expect(sightings.last()).toContainText('by Test Reviewer');
  await page.getByRole('button', { name: 'Contact sheet' }).click();
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('relevant');
  await expect(sightings).toHaveCount(1);
  await expect(page.getByTestId('shown-count')).toContainText('Showing 1 of 2. 2 reviewed.');

  const csv = (await download(page, 'CSV')).toString();
  expect(csv).toMatch(/Sighting,video-speech\.webm,People,No,0:00.*Relevant,By the <b>door<\/b>,Test Reviewer/);
  expect(csv).not.toContain('Sighting,video-no-audio.webm');
  expect(csv).toContain('1 of 2. Filtered by: marked relevant');
  expect(csv).toContain(sha256);
  await page.getByText(/^Review log/).click();
  await expect(page.getByRole('list', { name: 'Review log' })).toContainText('False alarm');
  const pdf = await download(page, 'PDF report');
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.includes('/DCTDecode')).toBe(true);
  expect((await download(page, 'Excel')).subarray(0, 2).toString()).toBe('PK');

  await page.getByRole('button', { name: 'Save results on this device' }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('list', { name: 'Saved results' }).getByRole('button', { name: /^CCTV: / }).click();
  await expect(sightings).toHaveCount(2);
  await expect(sightings.first().getByRole('button').first()).toBeDisabled();
  await expect(sightings.last().getByLabel('Note')).toHaveValue('By the <b>door</b>');
  await addFiles(page, 'video-speech.webm');
  await expect(sightings.last().getByRole('button').first()).toBeEnabled();
  await expect(files).toHaveCount(3);

  requests.check((url) => url.origin === new URL(baseURL!).origin);
  expect(errors).toEqual([]);
});

test('saves a clip that is a true copy, and refuses a file that has changed', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('./');
  await addFiles(page, 'video-speech.webm');
  await page.getByRole('button', { name: 'Find people' }).click();
  await expect(page.getByTestId('sighting-count')).toContainText('found.', { timeout: 60_000 });
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save clip' }).click()]);
  expect(saved.suggestedFilename()).toMatch(/^video-speech 0-00 to 0-\d\d\.webm$/);
  const clip = await readFile(await saved.path());
  await expect(page.getByText(/^Clip saved: .* It is copied from the original without re-compressing/)).toBeVisible();
  await page.getByText(/^Review log/).click();
  await expect(page.getByRole('list', { name: 'Review log' })).toContainText(createHash('sha256').update(clip).digest('hex'));
  // Compressed pictures copied unchanged appear byte for byte in both files.
  const original = await readFile(fixture('video-speech.webm'));
  expect(original.includes(clip.subarray(2000, 6000))).toBe(true);

  await page.getByRole('button', { name: 'Save results on this device' }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('list', { name: 'Saved results' }).getByRole('button', { name: /^CCTV: / }).click();
  const changed = Buffer.from(original);
  changed[changed.length - 100]! ^= 1;
  await page.getByLabel('CCTV files', { exact: true }).setInputFiles({ name: 'video-speech.webm', mimeType: 'video/webm', buffer: changed });
  await expect(page.getByRole('alert')).toContainText('is not the file that was scanned');
});

test('lists only people in the chosen area', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('./');
  await addFiles(page, 'video-speech.webm', 'video-no-audio.webm');
  await page.getByRole('button', { name: 'Choose an area in video-speech.webm' }).click();
  const picture = page.getByTestId('area-picture');
  await expect(picture).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  // The bottom left corner, away from the person in the middle.
  const frame = (await picture.boundingBox())!;
  await page.mouse.move(frame.x + 2, frame.y + frame.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width * 0.1, frame.y + frame.height - 2, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByLabel('Width (%)')).toHaveValue(/^(9|10)$/);
  await page.getByRole('button', { name: 'Use this area' }).click();
  await page.getByRole('button', { name: 'Find people' }).click();
  await expect(page.getByTestId('sighting-count')).toContainText('found.', { timeout: 60_000 });
  await expect(page.getByRole('list', { name: 'Sightings' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Sightings' })).toContainText('video-no-audio.webm');
});

test('finds the chosen objects, and lists one that stays put on its own', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./');
  await addFiles(page, 'objects.webm');
  await page.getByText('Look for: People').click();
  await page.getByRole('checkbox', { name: 'People' }).uncheck();
  await expect(page.getByRole('button', { name: 'Find objects' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Cat', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Cup' }).check();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: 'Find objects' }).click();
  await expect(page.getByTestId('sighting-count')).toContainText('found.', { timeout: 60_000 });
  const sightings = page.getByRole('list', { name: 'Sightings' }).getByRole('listitem');
  await expect(sightings.filter({ hasText: 'Cat, stayed in one place' })).toHaveCount(1);
  await expect(sightings.filter({ hasText: 'Cat, stayed in one place' }).locator('.time')).toHaveText(/^0:0[4-5] to 1:1\d$/);
  await expect(sightings.filter({ hasText: 'Cup' }).locator('.time')).toHaveText(/^0:2\d to 0:2[5-7]$/);
  await page.getByRole('combobox', { name: 'Type' }).selectOption('Cup');
  await expect(sightings).toHaveCount(1);
  const csv = (await download(page, 'CSV')).toString();
  expect(csv).toContain('Looked for: Cat, Cup');
  expect(csv).toMatch(/Sighting,objects\.webm,Cup,No,0:2/);
});

test('a cancelled scan keeps its place, and closing asks first', async ({ page }) => {
  test.setTimeout(90_000);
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
