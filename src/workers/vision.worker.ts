import { FaceDetector, FilesetResolver, ObjectDetector, type Detection as RawDetection } from '@mediapipe/tasks-vision';
import { serve } from '../engines/protocol';
import type { Detection } from '../lib/types';

export type VisionPayload =
  | { type: 'load'; base: string; kind: Detection['kind']; /** Finds these only, from this score up. */ only?: { labels: string[]; scoreFrom: number } }
  | { type: 'detect'; frame: ImageBitmap };

/** One detector per worker: MediaPipe's module loader can only start once in each. */
let detector: FaceDetector | ObjectDetector | null = null;
let kind: Detection['kind'] = 'face';

function toDetection(raw: RawDetection, width: number, height: number): Detection | null {
  const box = raw.boundingBox;
  if (!box) return null;
  const x = Math.min(1, Math.max(0, box.originX / width));
  const y = Math.min(1, Math.max(0, box.originY / height));
  // Face keypoints are dropped on purpose. The app only says where a face is.
  return {
    kind,
    label: kind === 'face' ? 'face' : (raw.categories[0]?.categoryName ?? 'object'),
    score: raw.categories[0]?.score ?? 0,
    box: { x, y, width: Math.min(1 - x, box.width / width), height: Math.min(1 - y, box.height / height) },
  };
}

serve<VisionPayload, never, Detection[]>(async (payload) => {
  if (payload.type === 'load') {
    kind = payload.kind;
    // Module workers have no importScripts, so use the ES module build of the WASM loader.
    const fileset = await FilesetResolver.forVisionTasks(payload.base.replace(/\/$/, ''), true);
    detector =
      kind === 'face'
        ? await FaceDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: `${payload.base}blaze_face_short_range.tflite`, delegate: 'CPU' },
            runningMode: 'IMAGE',
            minDetectionConfidence: 0.5,
          })
        : await ObjectDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: `${payload.base}efficientdet_lite2.tflite`, delegate: 'CPU' },
            runningMode: 'IMAGE',
            ...(!payload.only
              ? { scoreThreshold: 0.4, maxResults: 10 }
              : { scoreThreshold: payload.only.scoreFrom, maxResults: 25, categoryAllowlist: payload.only.labels }),
          });
    return [];
  }
  const { frame } = payload;
  try {
    const { width, height } = frame;
    return (detector?.detect(frame).detections ?? [])
      .map((raw) => toDetection(raw, width, height))
      .filter((detection) => detection !== null);
  } finally {
    frame.close();
  }
});
