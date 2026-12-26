import { expect, test } from '@playwright/test';
import { fixture, idle, position } from './helpers';

test.use({
  serviceWorkers: 'block',
  permissions: ['microphone'],
  launchOptions: async ({ launchOptions }, use) =>
    use({
      ...launchOptions,
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fixture('speech.wav')}`],
    }),
});

test('records from the microphone, then finds speech and can jump around', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Record from microphone' }).click();
  await expect(page.getByText('Recording started')).toBeAttached();
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByRole('heading', { name: /^Recording .*\.(webm|m4a)$/ })).toBeVisible();
  await idle(page);
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');
  await page.getByRole('slider', { name: 'Playback position' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => position(page)).toBeCloseTo(5, 0);
});
