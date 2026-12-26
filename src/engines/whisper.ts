import { UserError } from '../lib/errors';
import { cacheEngine, engineBase, modelBase, type Backend, type WhisperModel } from '../lib/models';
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
      { repo: model.repo, models: modelBase(model), backend, base: engineBase(engine), chunks, language },
      { ...options, transfer: chunks.map((chunk) => chunk.pcm.buffer) },
    );
  } catch (error) {
    // Transformers.js names the file it could not load. The rest of its wording varies.
    if (error instanceof Error && error.message.includes(modelBase(model))) {
      throw new UserError('model-download', 'The speech model could not be downloaded.', 'Wait a few minutes, then try again.');
    }
    throw error;
  } finally {
    client.dispose();
  }
}
