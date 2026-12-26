import type { Worker as TesseractWorker } from 'tesseract.js';
import { relaxedSimd, simd } from 'wasm-feature-detect';
import { abortError, throwIfAborted } from '../lib/errors';
import { cacheEngine, engineBase } from '../lib/models';
import { keepLine } from './ocr-filter';

/** The build Tesseract will pick on this device, so it can be stored for offline use. */
const coreFile = async () =>
  `tesseract-core-${(await relaxedSimd()) ? 'relaxedsimd-' : (await simd()) ? 'simd-' : ''}lstm.wasm.js`;

/** Tesseract brings its own worker, so this wraps it with the same cancel behaviour as the others. */
export class OcrEngine {
  private readonly worker: TesseractWorker;
  private constructor(worker: TesseractWorker) {
    this.worker = worker;
  }

  static async load(signal: AbortSignal): Promise<OcrEngine> {
    await cacheEngine('ocr', [engineBase('ocr') + (await coreFile())]);
    const { createWorker, OEM } = await import('tesseract.js');
    throwIfAborted(signal);
    const base = engineBase('ocr').replace(/\/$/, '');
    const worker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${base}/worker.min.js`,
      corePath: base,
      langPath: base,
      cacheMethod: 'none',
      errorHandler: (error: unknown) => console.error('Text recognition:', error),
    });
    const engine = new OcrEngine(worker);
    if (signal.aborted) {
      engine.dispose();
      throw abortError();
    }
    return engine;
  }

  async read(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<{ text: string; confidence: number } | null> {
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => {
        this.dispose();
        reject(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const { data } = await Promise.race([this.worker.recognize(canvas, {}, { blocks: true }), aborted]);
      const lines = (data.blocks ?? [])
        .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
        .map((line) => ({ text: line.text.trim(), confidence: line.confidence }))
        .filter((line) => keepLine(line.text, line.confidence));
      if (lines.length === 0) return null;
      const confidence = lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length / 100;
      return { text: lines.map((line) => line.text).join('\n'), confidence };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  dispose() {
    void this.worker.terminate();
  }
}
