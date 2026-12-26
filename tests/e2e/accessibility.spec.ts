import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { idle, mockWhisper, openFile, transcribe } from './helpers';

test.use({ serviceWorkers: 'block' });

async function audit(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), where).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`meets WCAG 2.2 AA checks at 360 pixels wide, ${colorScheme}`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 360, height: 740 });
    await mockWhisper(context);
    await page.goto('./');
    await audit(page, 'start');
    await openFile(page, 'video-speech.webm');
    await idle(page);
    await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await audit(page, 'dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Transcribe', exact: true })).toBeFocused();
    await transcribe(page);
    await idle(page);
    await page.getByRole('button', { name: 'Save results on this device' }).click();
    await expect(page.getByRole('list', { name: 'Saved results' })).toBeVisible();
    await audit(page, 'results');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.goto('./#/privacy');
    await expect(page.getByRole('heading', { name: 'Privacy' })).toBeFocused();
    await audit(page, 'privacy');
  });
}

test('the main flow works from the keyboard alone', async ({ page }) => {
  // Listening from the start gives Playwright time to take over the file picker before Enter.
  const picker = page.waitForEvent('filechooser');
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeFocused();
  await page.keyboard.press('Enter');
  await (await picker).setFiles('tests/fixtures/speech.wav');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');
});
