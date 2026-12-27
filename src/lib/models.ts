import type { ModelId } from './capabilities';

export interface WhisperModel {
  id: ModelId;
  name: string;
  repo: string;
  /** Pinned commit. The files behind it cannot change. */
  revision: string;
  bytes: Record<Backend, number>;
}

export type Backend = 'webgpu' | 'wasm';

/** The q8 encoders are bigger and make many more mistakes than q4: see DECISIONS.md. */
export const PRECISION = {
  webgpu: { encoder_model: 'q4', decoder_model_merged: 'q4' },
  wasm: { encoder_model: 'q4', decoder_model_merged: 'q8' },
} as const;

const SUFFIX = { q4: '_q4', q8: '_quantized' } as const;

export const MODELS: Record<ModelId, WhisperModel> = {
  tiny: {
    id: 'tiny',
    name: 'Whisper tiny',
    repo: 'onnx-community/whisper-tiny',
    revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',
    bytes: { webgpu: 9_020_667 + 86_713_702, wasm: 9_020_667 + 30_719_241 },
  },
  base: {
    id: 'base',
    name: 'Whisper base',
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    bytes: { webgpu: 18_772_451 + 123_602_419, wasm: 18_772_451 + 53_693_315 },
  },
  small: {
    id: 'small',
    name: 'Whisper small',
    repo: 'onnx-community/whisper-small',
    revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    bytes: { webgpu: 66_182_104 + 233_149_327, wasm: 66_182_104 + 156_750_845 },
  },
};

/** RF-DETR nano. Finds more objects with fewer mistakes than MediaPipe's detector, but is slower. */
export const DETECTOR = {
  name: 'RF-DETR nano (int8)',
  repo: 'onnx-community/rfdetr_nano-ONNX',
  revision: 'eae21cee0687a91bcf9fa071605c48d7705d2d91',
  file: 'onnx/model_quantized.onnx',
  bytes: 28_826_010,
};

/**
 * Every GitHub Pages site on an account shares one set of caches, so these names must be specific
 * to this app. vite.config.ts repeats the engine cache name for the service worker.
 */
export const MODEL_CACHE = 'civil-transcribe-models';
export const ENGINE_CACHE = 'civil-transcribe-engines';
/** Hosts send Vary headers that would make a stored copy look like a different file. */
const ANY_VARY = { ignoreVary: true };

/** The folder on this site that holds a model. scripts/fetch-models.mjs fills it at build time. */
export const modelBase = ({ repo, revision }: Pick<WhisperModel, 'repo' | 'revision'>) =>
  new URL(`${import.meta.env.BASE_URL}models/${repo.split('/')[1]}-${revision.slice(0, 12)}/`, location.href).href;

export const detectorUrl = () => modelBase(DETECTOR) + DETECTOR.file;

export function weightUrls(model: WhisperModel, backend: Backend): string[] {
  return Object.entries(PRECISION[backend]).map(
    ([file, precision]) =>
      `${modelBase(model)}onnx/${file}${SUFFIX[precision]}.onnx`,
  );
}

export async function isModelDownloaded(model: WhisperModel, backend: Backend): Promise<boolean> {
  if (!('caches' in globalThis)) return false;
  const cache = await caches.open(MODEL_CACHE);
  const found = await Promise.all(weightUrls(model, backend).map((url) => cache.match(url, ANY_VARY)));
  return found.every(Boolean);
}

/** Removes files for models this version does not use, including any stored from Hugging Face. */
export async function pruneModels(): Promise<void> {
  if (!('caches' in globalThis) || !(await caches.has(MODEL_CACHE))) return;
  const cache = await caches.open(MODEL_CACHE);
  const current = [...Object.values(MODELS), DETECTOR].map(modelBase);
  for (const request of await cache.keys()) {
    if (!current.some((base) => request.url.startsWith(base))) await cache.delete(request);
  }
}

/** Stores a model file for offline use. False if it could not be downloaded. If storage is full, the worker fetches it itself. */
export async function cacheModel(
  url: string,
  bytes: number,
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<boolean> {
  if (!('caches' in globalThis)) return true;
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  if (!cache || (await cache.match(url, ANY_VARY))) return true;
  const response = await fetch(url, { signal, credentials: 'omit' }).catch((error: unknown) => {
    if (signal.aborted) throw error;
    return null;
  });
  if (!response?.ok || !response.body) return false;
  let done = 0;
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(part, controller) {
        done += part.length;
        onProgress?.(done, bytes);
        controller.enqueue(part);
      },
    }),
  );
  try {
    await cache.put(url, new Response(counted, { headers: { 'content-type': 'application/octet-stream' } }));
  } catch (error) {
    if (signal.aborted) throw error;
    console.warn('Could not store the detector for offline use', error);
  }
  return true;
}

/** Engine files are included: they are re-fetched from this site when next needed. */
export async function removeModels(): Promise<void> {
  await Promise.all([caches.delete(MODEL_CACHE), caches.delete(ENGINE_CACHE)]);
}

const ENGINE_FILES = {
  vad: ['silero_vad_legacy.onnx', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'],
  'whisper-wasm': ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'],
  'whisper-webgpu': ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'],
  vision: ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm'],
  ocr: ['worker.min.js', 'eng.traineddata.gz'],
} as const;

export type EngineName = keyof typeof ENGINE_FILES;

const folderOf = (engine: EngineName) => engine.split('-')[0] as keyof typeof __ENGINE_DIRS__;

export const engineBase = (engine: EngineName) =>
  new URL(`${import.meta.env.BASE_URL}${__ENGINE_DIRS__[folderOf(engine)]}`, location.href).href;

/**
 * Puts an engine's files in the cache before it starts. The service worker serves them from there.
 * Doing it here, rather than hoping the service worker saw the first request, means offline use
 * does not depend on how quickly it took control of the page.
 */
export async function cacheEngine(
  engine: EngineName,
  extra: string[] = [],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (!('caches' in globalThis)) return;
  const base = engineBase(engine);
  const urls = [
    ...ENGINE_FILES[engine].map((file) => base + file),
    ...extra.map((url) => new URL(url, base).href),
  ];
  try {
    const cache = await caches.open(ENGINE_CACHE);
    await pruneOldEngines(cache);
    let done = 0;
    for (const url of urls) {
      if (!(await cache.match(url, ANY_VARY))) {
        const response = await fetch(url, { credentials: 'omit' });
        if (response.ok) await cache.put(url, response);
      }
      onProgress?.(++done, urls.length);
    }
  } catch (error) {
    // Storage may be full or blocked. The engine can still load over the network.
    console.warn('Could not store engine files for offline use', error);
  }
}

async function pruneOldEngines(cache: Cache) {
  const current = Object.values(__ENGINE_DIRS__);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path.includes('/engines/') && !current.some((dir) => path.includes(dir))) await cache.delete(request);
  }
}
