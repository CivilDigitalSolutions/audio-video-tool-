import { UserError } from '../lib/errors';
import { cacheEngine, engineBase } from '../lib/models';
import type { Detection, ScreenText, VisionFrame } from '../lib/types';
import workerUrl from '../workers/vision.worker.ts?worker&url';
import type { VisionPayload } from '../workers/vision.worker';
import { EngineClient } from './client';
import { openDetectors, type ObjectDetector } from './detector';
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

const FACE_MODEL = 'blaze_face_short_range.tflite';
/** Used by CCTV scans, where speed matters most. */
export const PEOPLE_MODEL = 'efficientdet_lite2.tflite';
const OBJECTS_FROM = 0.4;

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
  const detectors: (EngineClient<VisionPayload, Detection[]> | ObjectDetector)[] = [];
  let ocr: OcrEngine | null = null;
  try {
    onProgress('Loading the video tools', 0, 0);
    if (options.faces) {
      needGraphics();
      const base = engineBase('vision');
      await cacheEngine('vision', [workerUrl, base + FACE_MODEL]);
      const detector = new EngineClient<VisionPayload, Detection[]>(workerUrl);
      detectors.push(detector);
      await detector.run({ type: 'load', base, kind: 'face' }, { signal });
    }
    if (options.objects) {
      const onDownload = (done: number, total: number) => onProgress('Loading the video tools', done, total);
      detectors.push(...(await openDetectors({ labels: null, scoreFrom: OBJECTS_FROM, signal, workers: 1, onProgress: onDownload })));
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
