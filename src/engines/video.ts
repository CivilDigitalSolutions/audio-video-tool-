import { UserError } from '../lib/errors';
import { cacheEngine, engineBase } from '../lib/models';
import type { Detection, ScreenText, VisionFrame } from '../lib/types';
import workerUrl from '../workers/vision.worker.ts?worker&url';
import type { VisionPayload } from '../workers/vision.worker';
import { EngineClient } from './client';
import { hasChanged, sampleFrames, thumbprint } from './frames';
import { OcrEngine } from './ocr';

export interface VideoOptions {
  faces: boolean;
  objects: boolean;
  text: boolean;
  /** Seconds between frames. */
  interval: number;
}

export interface VideoHandlers {
  signal: AbortSignal;
  onProgress: (stage: string, done: number, total: number) => void;
  onFrame: (frame: VisionFrame) => void;
  onText: (text: ScreenText) => void;
}

export const MODEL_FILES = { face: 'blaze_face_short_range.tflite', object: 'efficientdet_lite2.tflite' } as const;

/** MediaPipe cannot start without WebGL, even though it runs on the processor. */
export function needGraphics() {
  const canvas = document.createElement('canvas');
  if (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) return;
  throw new UserError(
    'graphics',
    'Your browser has graphics support (WebGL) turned off, which this check needs.',
    'Turn on hardware acceleration in your browser settings and restart it, or try another browser.',
  );
}

export async function analyseVideo(
  url: string,
  duration: number,
  options: VideoOptions,
  { signal, onProgress, onFrame, onText }: VideoHandlers,
): Promise<void> {
  const kinds: Detection['kind'][] = [
    ...(options.faces ? (['face'] as const) : []),
    ...(options.objects ? (['object'] as const) : []),
  ];
  const detectors: EngineClient<VisionPayload, Detection[]>[] = [];
  let ocr: OcrEngine | null = null;
  try {
    onProgress('Loading the video tools', 0, 0);
    if (kinds.length > 0) {
      needGraphics();
      const base = engineBase('vision');
      await cacheEngine('vision', [workerUrl, ...kinds.map((kind) => base + MODEL_FILES[kind])]);
      for (const kind of kinds) {
        const detector = new EngineClient<VisionPayload, Detection[]>(workerUrl);
        detectors.push(detector);
        await detector.run({ type: 'load', base, kind }, { signal });
      }
    }
    if (options.text) ocr = await OcrEngine.load(signal);

    const total = Math.max(1, Math.ceil(duration / options.interval));
    let done = 0;
    let lastRead: Uint8Array | null = null;
    let lastText = '';
    for await (const { time, canvas } of sampleFrames(url, duration, options.interval, signal)) {
      onProgress('Checking video frames', done, total);
      if (detectors.length > 0) {
        const found = await Promise.all(
          detectors.map(async (detector) => {
            const frame = await createImageBitmap(canvas);
            return detector.run({ type: 'detect', frame }, { signal, transfer: [frame] });
          }),
        );
        const detections = found.flat();
        if (detections.length > 0) onFrame({ time, detections });
      }
      if (ocr) {
        const print = thumbprint(canvas);
        if (hasChanged(lastRead, print)) {
          lastRead = print;
          const found = await ocr.read(canvas, signal);
          if (found && found.text !== lastText) onText({ time, ...found });
          lastText = found?.text ?? '';
        }
      }
      done++;
    }
    onProgress('Checking video frames', total, total);
  } finally {
    for (const detector of detectors) detector.dispose();
    ocr?.dispose();
  }
}
