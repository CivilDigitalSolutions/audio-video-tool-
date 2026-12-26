// Single source of truth for the self-hosted engine files.
// Folders carry the package version, so a new release never reuses a stale cached file.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const version = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;

// The VAD package and Transformers.js depend on different ONNX Runtime builds.
const resolveOrt = (pkg) => {
  const req = createRequire(join(nm, pkg, 'package.json'));
  return dirname(dirname(req.resolve('onnxruntime-web')));
};
export const vadOrt = resolveOrt('@ricky0123/vad-web');
const hfOrt = resolveOrt('@huggingface/transformers');
const vad = join(nm, '@ricky0123/vad-web');
const mp = join(nm, '@mediapipe/tasks-vision');
const tess = join(nm, 'tesseract.js');
const core = join(nm, 'tesseract.js-core');
const lang = join(nm, '@tesseract.js-data/eng/4.0.0_best_int');
const models = join(root, 'vendor/models');

const ORT = 'ort-wasm-simd-threaded';
export const engines = {
  vad: {
    dir: `vad-${version(vad)}-ort-${version(vadOrt)}`,
    files: [
      [join(vad, 'dist'), 'silero_vad_legacy.onnx'],
      [join(vadOrt, 'dist'), `${ORT}.mjs`],
      [join(vadOrt, 'dist'), `${ORT}.wasm`],
    ],
  },
  whisper: {
    dir: `whisper-ort-${version(hfOrt)}`,
    files: [
      [join(hfOrt, 'dist'), `${ORT}.mjs`],
      [join(hfOrt, 'dist'), `${ORT}.wasm`],
      [join(hfOrt, 'dist'), `${ORT}.asyncify.mjs`],
      [join(hfOrt, 'dist'), `${ORT}.asyncify.wasm`],
    ],
  },
  vision: {
    dir: `mediapipe-${version(mp)}`,
    files: [
      [join(mp, 'wasm'), 'vision_wasm_module_internal.js'],
      [join(mp, 'wasm'), 'vision_wasm_module_internal.wasm'],
      [models, 'blaze_face_short_range.tflite'],
      [models, 'efficientdet_lite2.tflite'],
    ],
  },
  ocr: {
    dir: `tesseract-${version(tess)}-core-${version(core)}`,
    files: [
      [join(tess, 'dist'), 'worker.min.js'],
      [core, 'tesseract-core-lstm.wasm.js'],
      [core, 'tesseract-core-simd-lstm.wasm.js'],
      [core, 'tesseract-core-relaxedsimd-lstm.wasm.js'],
      [lang, 'eng.traineddata.gz'],
    ],
  },
};

export const engineDirs = Object.fromEntries(
  Object.entries(engines).map(([name, { dir }]) => [name, `engines/${dir}/`]),
);
