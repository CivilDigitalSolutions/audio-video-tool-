import { UserError } from '../lib/errors';
import { DETECTOR, cacheEngine, cacheModel, detectorUrl, engineBase } from '../lib/models';
import type { Detection } from '../lib/types';
import workerUrl from '../workers/detector.worker.ts?worker&url';
import type { DetectorPayload } from '../workers/detector.worker';
import { EngineClient } from './client';

export type ObjectDetector = EngineClient<DetectorPayload, Detection[]>;

interface Options {
  labels: string[] | null;
  scoreFrom: number;
  signal: AbortSignal;
  /** Each worker uses one processor core. */
  workers: number;
  onProgress?: (done: number, total: number) => void;
}

/** Starts the accurate object detector. The caller disposes of the workers. */
export async function openDetectors({ labels, scoreFrom, signal, workers, onProgress }: Options): Promise<ObjectDetector[]> {
  await cacheEngine('whisper-wasm', [workerUrl]);
  const model = detectorUrl();
  if (!(await cacheModel(model, DETECTOR.bytes, signal, onProgress))) {
    throw new UserError('model-download', 'The object detector could not be downloaded.', 'Wait a few minutes, then try again.');
  }
  const clients = Array.from({ length: workers }, () => new EngineClient<DetectorPayload, Detection[]>(workerUrl));
  try {
    const runtime = engineBase('whisper-wasm');
    await Promise.all(clients.map((client) => client.run({ type: 'load', runtime, model, labels, scoreFrom }, { signal })));
    return clients;
  } catch (error) {
    for (const client of clients) client.dispose();
    throw error;
  }
}
