import { cacheEngine, engineBase, type Backend, type WhisperModel } from '../lib/models';
import { chunkForWhisper } from '../lib/regions';
import { SAMPLE_RATE, type Region } from '../lib/types';
import workerUrl from '../workers/whisper.worker.ts?worker&url';
import type { WhisperPartial, WhisperPayload, WhisperResult } from '../workers/whisper.worker';
import { EngineClient, type RunOptions } from './client';

export interface TranscribeRequest {
  pcm: Int16Array;
  regions: Region[];
  model: WhisperModel;
  backend: Backend;
  language: string | null;
}

export async function transcribe(
  { pcm, regions, model, backend, language }: TranscribeRequest,
  options: RunOptions<WhisperPartial>,
): Promise<WhisperResult> {
  const engine = `whisper-${backend}` as const;
  options.onProgress?.('Loading the transcription engine', 0, 0);
  await cacheEngine(engine, [workerUrl]);
  const chunks = chunkForWhisper(regions, pcm).map((region) => ({
    region,
    pcm: pcm.slice(Math.floor(region.start * SAMPLE_RATE), Math.ceil(region.end * SAMPLE_RATE)),
  }));
  const client = new EngineClient<WhisperPayload, WhisperResult, WhisperPartial>(workerUrl);
  try {
    return await client.run(
      { repo: model.repo, revision: model.revision, backend, base: engineBase(engine), chunks, language },
      { ...options, transfer: chunks.map((chunk) => chunk.pcm.buffer) },
    );
  } finally {
    client.dispose();
  }
}
