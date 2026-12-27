import * as ort from 'onnxruntime-web/wasm';
import { serve } from '../engines/protocol';
import { MODEL_CACHE } from '../lib/models';
import { withoutRepeats } from '../lib/motion';
import { COCO } from '../lib/objects';
import type { Detection } from '../lib/types';

export type DetectorPayload =
  | { type: 'load'; runtime: string; model: string; /** What to find, or null for everything. */ labels: string[] | null; scoreFrom: number }
  | { type: 'detect'; frame: ImageBitmap };

/** The model was trained on squares of this size, with these averages for red, green and blue. */
const SIZE = 384;
const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

let session: ort.InferenceSession | null = null;
let wanted: [number, string][] = [];
let scoreFrom = 0;
const canvas = new OffscreenCanvas(SIZE, SIZE);
const context = canvas.getContext('2d', { willReadFrequently: true })!;
const input = new Float32Array(3 * SIZE * SIZE);

async function readModel(url: string): Promise<ArrayBuffer> {
  const stored = await caches.open(MODEL_CACHE).then((cache) => cache.match(url, { ignoreVary: true })).catch(() => undefined);
  const response = stored ?? (await fetch(url));
  if (!response.ok) throw new Error(`Detector not available (${response.status})`);
  return response.arrayBuffer();
}

serve<DetectorPayload, never, Detection[]>(async (payload) => {
  if (payload.type === 'load') {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = payload.runtime;
    ort.env.logLevel = 'error';
    session = await ort.InferenceSession.create(await readModel(payload.model), { executionProviders: ['wasm'] });
    const { labels } = payload;
    wanted = [...COCO].filter(([, label]) => !labels || labels.includes(label));
    scoreFrom = payload.scoreFrom;
    return [];
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(payload.frame, 0, 0, SIZE, SIZE);
  payload.frame.close();
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  for (let i = 0, plane = SIZE * SIZE; i < plane; i++) {
    for (let c = 0; c < 3; c++) input[c * plane + i] = (data[i * 4 + c]! / 255 - MEAN[c]!) / SPREAD[c]!;
  }
  const output = await session!.run({ [session!.inputNames[0]!]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
  const logits = output.logits!;
  const [scores, boxes] = [logits.data as Float32Array, output.pred_boxes!.data as Float32Array];
  const [, guesses, classes] = logits.dims as [number, number, number];
  const found: Detection[] = [];
  for (let g = 0; g < guesses; g++) {
    for (const [id, label] of wanted) {
      const score = 1 / (1 + Math.exp(-scores[g * classes + id]!));
      if (score < scoreFrom) continue;
      const [cx, cy, w, h] = boxes.subarray(g * 4, g * 4 + 4) as unknown as [number, number, number, number];
      const [x, y] = [Math.max(0, cx - w / 2), Math.max(0, cy - h / 2)];
      found.push({ kind: 'object', label, score, box: { x, y, width: Math.min(1, cx + w / 2) - x, height: Math.min(1, cy + h / 2) - y } });
    }
  }
  return withoutRepeats(found);
});
