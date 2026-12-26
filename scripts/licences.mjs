// Gathers the licence texts of everything shipped to the browser into public/licences.txt.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SHIPPED = [
  'react', 'react-dom', 'scheduler', '@huggingface/transformers', '@huggingface/jinja', '@huggingface/tokenizers',
  'onnxruntime-web', 'onnxruntime-common', '@ricky0123/vad-web', '@mediapipe/tasks-vision', 'tesseract.js',
  'tesseract.js-core', '@tesseract.js-data/eng', 'wasm-feature-detect', 'idb', 'mediabunny', 'jspdf', 'fflate',
  'fast-png', 'write-excel-file', 'hash-wasm', 'workbox-core',
];
const NO_FILE = {
  '@ricky0123/vad-web': 'ISC licence. Copyright the @ricky0123/vad contributors. https://github.com/ricky0123/vad',
};
const parts = SHIPPED.map((name) => {
  const dir = join('node_modules', name);
  if (!existsSync(dir)) throw new Error(`${name} is listed in scripts/licences.mjs but is not installed`);
  const { version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : (NO_FILE[name] ?? `Licensed under ${license}.`);
  return `${name} ${version} (${license})\n\n${text}`;
});
const models = readFileSync('THIRD_PARTY.md', 'utf8').split('## Models')[1].split('## Test files')[0].trim();
writeFileSync('public/licences.txt', `Software used by Civil Transcribe\n\n${parts.join(`\n\n${'='.repeat(72)}\n\n`)}\n\n${'='.repeat(72)}\n\nModels\n\n${models}\n`);
