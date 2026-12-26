import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('MediaPipe stays on the last release without usage logging', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(pkg.dependencies['@mediapipe/tasks-vision']).toBe('0.10.35');
});
