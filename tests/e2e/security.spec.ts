import { expect, test, type Page, type Worker } from '@playwright/test';
import { mockWhisper, openFile, transcribe } from './helpers';

test.use({ serviceWorkers: 'block' });

/** Runs in a later task, because browser tools exempt code they run directly from the eval rules. */
const attempts = () =>
  new Promise<string[]>((done) =>
    setTimeout(async () => {
      const allowed: string[] = [];
      const attempt = async (name: string, action: () => unknown) => {
        try {
          await action();
          allowed.push(name);
        } catch {
          // Blocked, as it should be.
        }
      };
      await attempt('send data to another site', () => fetch('https://example.com/', { method: 'POST', mode: 'no-cors', body: 'x' }));
      await attempt('load from another site', () => fetch('https://example.com/', { mode: 'no-cors' }));
      await attempt('contact Hugging Face', () => fetch('https://huggingface.co/', { mode: 'no-cors' }));
      await attempt('eval', () => (0, eval)('1'));
      await attempt('new Function', () => new Function('return 1')());
      done(allowed);
    }, 0),
  );

test('the page and its workers cannot contact other sites or run text as code', async ({ page, context }) => {
  // Answer every request, so that "blocked" can only mean the policy blocked it.
  await context.route(/^https:\/\/(example\.com|huggingface\.co)\//, (route) => route.fulfill({ body: 'ok' }));
  await mockWhisper(context, { delay: 3000 });
  await page.goto('./');
  expect(await page.evaluate(attempts)).toEqual([]);
  expect(
    await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'document.body.dataset.injected = "yes"';
      document.head.append(script);
      return document.body.dataset.injected;
    }),
  ).toBeUndefined();

  await openFile(page, 'speech.wav');
  await expect(page.getByTestId('speech-summary')).toContainText('of speech');
  const [worker] = await Promise.all([page.waitForEvent('worker') as Promise<Worker>, transcribe(page)]);
  expect(await worker.evaluate(attempts)).toEqual([]);
});

test('does not run inside another page', async ({ page, baseURL }) => {
  await page.goto('./');
  // Framing itself is allowed by the browser, so use a same-origin blank page as the outer site.
  await page.route('**/outer.html', (route) => route.fulfill({ contentType: 'text/html', body: `<iframe src="${baseURL}"></iframe>` }));
  await page.goto('./outer.html');
  const frame = page.frameLocator('iframe');
  await expect(frame.getByText('does not run inside another page')).toBeVisible();
  await expect(frame.getByRole('button')).toHaveCount(0);
});

test('model files stored by older versions are cleared', async ({ page }) => {
  await page.goto('./');
  const stored = () => page.evaluate(async () => (await (await caches.open('civil-transcribe-models')).keys()).length);
  await page.evaluate(async () => (await caches.open('civil-transcribe-models')).put('https://huggingface.co/old.onnx', new Response('x')));
  expect(await stored()).toBe(1);
  await page.reload();
  await expect.poll(stored).toBe(0);
});

test('removing models leaves other apps on the same address alone', async ({ page }: { page: Page }) => {
  await page.goto('./');
  await openFile(page, 'silence.wav');
  await expect(page.getByTestId('speech-summary')).toHaveText('No speech found.');
  await page.evaluate(() => caches.open('another-app'));
  const names = () => page.evaluate(() => caches.keys());
  expect(await names()).toContain('civil-transcribe-engines');
  await page.getByRole('button', { name: 'Remove downloaded models' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove models' }).click();
  await expect.poll(names).toEqual(['another-app']);
});
