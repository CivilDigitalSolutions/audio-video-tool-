import { expect, test } from '@playwright/test';

test('the app opens under its base path with a valid manifest', async ({ page, request, baseURL }) => {
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'Civil Transcribe' })).toBeVisible();
  const manifest = await (await request.get(`${baseURL}manifest.webmanifest`)).json();
  const base = new URL(baseURL!).pathname;
  expect(manifest).toMatchObject({ id: base, start_url: base, scope: base, display: 'standalone' });
  for (const icon of manifest.icons) {
    expect((await request.get(`${baseURL}${icon.src}`)).ok()).toBe(true);
  }
});
