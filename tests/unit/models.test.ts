import { expect, test, vi } from 'vitest';
import { modelDir, models } from '../../scripts/models.mjs';
import { MODELS, modelBase, weightUrls } from '../../src/lib/models';

test('the app asks for exactly the model files the build hosts', () => {
  vi.stubGlobal('location', { href: 'https://site.example/' });
  for (const model of Object.values(MODELS)) {
    const hosted = models.find((m) => m.repo === model.repo && m.revision === model.revision)!;
    const base = modelBase(model);
    expect(new URL(base).pathname).toBe(`/${modelDir(hosted)}/`);
    for (const backend of ['wasm', 'webgpu'] as const) {
      const sizes = weightUrls(model, backend).map((url) => hosted.files[url.slice(base.length)]?.[0]);
      expect(sizes.reduce((sum: number, size) => sum + size!, 0)).toBe(model.bytes[backend]);
    }
  }
  vi.unstubAllGlobals();
});
