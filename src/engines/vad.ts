import { cacheEngine, engineBase } from '../lib/models';
import { clampRegion, mergeRegions } from '../lib/regions';
import { SAMPLE_RATE, type Region } from '../lib/types';
import workerUrl from '../workers/vad.worker.ts?worker&url';
import type { VadPayload } from '../workers/vad.worker';
import { EngineClient, type RunOptions } from './client';

export type Sensitivity = 'low' | 'medium' | 'high';

const THRESHOLDS = {
  low: { positiveSpeechThreshold: 0.75, negativeSpeechThreshold: 0.55, minSpeechMs: 400, confirmThreshold: 0.95 },
  medium: { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 250, confirmThreshold: 0.85 },
  high: { positiveSpeechThreshold: 0.3, negativeSpeechThreshold: 0.2, minSpeechMs: 100, confirmThreshold: 0 },
} as const;

export async function findSpeech(pcm: Int16Array, sensitivity: Sensitivity, options: RunOptions<Region>): Promise<Region[]> {
  options.onProgress?.('Loading the speech detector', 0, 0);
  await cacheEngine('vad', [workerUrl]);
  const client = new EngineClient<VadPayload, Region[], Region>(workerUrl);
  try {
    const found = await client.run({ pcm, base: engineBase('vad'), ...THRESHOLDS[sensitivity] }, options);
    const duration = pcm.length / SAMPLE_RATE;
    return mergeRegions(found.map((region) => clampRegion(region, duration)), 0.1);
  } finally {
    client.dispose();
  }
}
