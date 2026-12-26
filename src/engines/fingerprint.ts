import workerUrl from '../workers/fingerprint.ts?worker&url';
import { EngineClient } from './client';

/** The SHA-256 of a file of any size. Any change to the file, however small, gives a different one. */
export async function fingerprint(file: File, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<string> {
  const worker = new EngineClient<File, string>(workerUrl);
  try {
    return await worker.run(file, { signal, onProgress: (_, done, total) => onProgress(done, total) });
  } finally {
    worker.dispose();
  }
}
