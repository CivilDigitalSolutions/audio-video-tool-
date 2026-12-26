import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openFile, watchErrors } from './helpers';

test('opens and finds speech with no connection after one visit', async ({ page, context }) => {
  const errors = watchErrors(page);
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await openFile(page, 'speech.wav');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Turn recordings into text, privately' })).toBeVisible();
  await openFile(page, 'speech.wav');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');

  // Exports load their code on demand, so check that it was stored too.
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF report' }).click()]);
  expect(file.suggestedFilename()).toBe('speech.pdf');
  expect(errors).toEqual([]);
});

test('says what to do when an engine is needed offline for the first time', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await openFile(page, 'speech.wav');
  await expect(page.getByRole('alert')).toContainText('Connect to the internet, then try again');
});

test('offers an update without reloading by itself', async ({ page }) => {
  // Playwright cannot change service worker updates in flight, so serve the build from here.
  const base = '/audio-video-tool-/';
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  let version = 1;
  const server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname.replace(base, '') || 'index.html';
    readFile(join('dist', path)).then(
      (body) => {
        response.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream');
        response.end(path === 'sw.js' ? `${body.toString()}\n// version ${version}` : body);
      },
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, done));
  try {
    await page.goto(`http://localhost:${(server.address() as AddressInfo).port}${base}`);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await expect(page.getByText('Update available.')).toHaveCount(0);

    version = 2;
    await page.evaluate(() => {
      document.body.dataset.sameVisit = 'yes';
      return navigator.serviceWorker.getRegistration().then((r) => r!.update()).then(() => undefined);
    });
    await expect(page.getByText('Update available.')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-same-visit', 'yes');

    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Update now' }).click()]);
    await expect(page.getByRole('link', { name: 'Civil Transcribe' })).toBeVisible();
    await expect(page.getByText('Update available.')).toHaveCount(0);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
