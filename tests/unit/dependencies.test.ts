import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('MediaPipe stays on the last release without usage logging', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(pkg.dependencies['@mediapipe/tasks-vision']).toBe('0.10.35');
});

test('the object detector and Whisper use the same ONNX Runtime, as they share its files', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const transformers = JSON.parse(readFileSync('node_modules/@huggingface/transformers/package.json', 'utf8'));
  expect(pkg.dependencies['onnxruntime-web']).toBe(transformers.dependencies['onnxruntime-web']);
});
