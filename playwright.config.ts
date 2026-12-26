import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const BASE = '/audio-video-tool-/';
// Cloud development machines keep a system Chromium here. CI and laptops use Playwright's own.
const systemChromium = '/opt/pw-browsers/chromium';
const executablePath = existsSync(systemChromium) ? systemChromium : undefined;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 3,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.LIVE_URL ?? `http://localhost:4173${BASE}`,
    trace: 'retain-on-failure',
    launchOptions: { executablePath },
  },
  webServer: process.env.LIVE_URL
    ? undefined
    : { command: 'npm run preview', url: `http://localhost:4173${BASE}`, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'chromium', testIgnore: /real-model/, use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } },
    { name: 'model', testMatch: /real-model/, timeout: 900_000, use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } },
  ],
});
