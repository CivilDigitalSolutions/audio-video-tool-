import { join } from 'node:path';
import { expect, type BrowserContext, type Page, type Request } from '@playwright/test';

export const fixture = (name: string) => join(import.meta.dirname, '../fixtures', name);

/**
 * Stands in for the Whisper worker by answering the request for its script. The site under test
 * is still exactly what gets deployed. It speaks the protocol in src/engines/protocol.ts.
 */
export async function mockWhisper(context: BrowserContext, { delay = 50 } = {}) {
  await context.route(/whisper\.worker-[^/]+\.js$/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        self.onmessage = async ({ data: { id, payload } }) => {
          const total = payload.chunks.length;
          self.postMessage({ id, type: 'progress', stage: 'Loading the transcription model', done: 5e6, total: 1e7 });
          for (let i = 0; i < total; i++) {
            const { region } = payload.chunks[i];
            await wait(${delay});
            self.postMessage({ id, type: 'progress', stage: 'Transcribing', done: i, total });
            const text = 'Test line ' + (i + 1) + ' <img src=x onerror=alert(1)>';
            self.postMessage({ id, type: 'partial', value: { segments: [{ id: String(i), start: region.start, end: region.end, text, confidence: i === 1 ? 0.41 : 0.92 }] } });
          }
          self.postMessage({ id, type: 'complete', value: { language: payload.language ?? 'en' } });
        };
        self.postMessage({ type: 'ready' });
      `,
    }),
  );
}

export async function openFile(page: Page, name: string) {
  await page.getByLabel('Audio or video file').setInputFiles(fixture(name));
}

export async function transcribe(page: Page) {
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Download/ }).click();
}

export const position = (page: Page) =>
  page.locator('audio, video').first().evaluate((el) => (el as HTMLMediaElement).currentTime);

export const idle = (page: Page) => expect(page.getByTestId('progress')).toHaveCount(0, { timeout: 60_000 });

/** Records everything a page and its workers ask for. */
export function watchRequests(context: BrowserContext) {
  const seen: Request[] = [];
  context.on('request', (request) => seen.push(request));
  return {
    seen,
    check(allowed: (url: URL) => boolean) {
      for (const request of seen) {
        const url = new URL(request.url());
        if (url.protocol === 'blob:' || url.protocol === 'data:') continue;
        expect(allowed(url), `unexpected request to ${url.href}`).toBe(true);
        expect(request.postDataBuffer(), `request body sent to ${url.href}`).toBeNull();
        expect(['GET', 'HEAD'], `${request.method()} ${url.href}`).toContain(request.method());
      }
    },
  };
}

/** Fails on page errors and on anything the Content Security Policy had to block. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}
