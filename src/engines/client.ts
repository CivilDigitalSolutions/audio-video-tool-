import { abortError } from '../lib/errors';
import type { WorkerEvent, WorkerRequest } from './protocol';

export interface RunOptions<Partial> {
  signal?: AbortSignal;
  transfer?: Transferable[];
  onProgress?: (stage: string, done: number, total: number) => void;
  onPartial?: (value: Partial) => void;
}

interface Pending<Partial, Result> extends RunOptions<Partial> {
  resolve: (value: Result) => void;
  reject: (error: unknown) => void;
}

/** Owns one worker. Aborting any run terminates the worker, which stops the work for certain. */
export class EngineClient<Payload, Result, Partial = never> {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending<Partial, Result>>();
  private nextId = 1;
  private readonly url: string;

  constructor(url: string) {
    this.url = new URL(url, location.href).href;
  }

  /**
   * A worker started from a blob: URL inherits the page's Content Security Policy. One started
   * straight from its own URL does not, and GitHub Pages cannot send the policy as a header.
   */
  private async start(): Promise<Worker> {
    const blobUrl = URL.createObjectURL(
      new Blob([`import ${JSON.stringify(this.url)};`], { type: 'text/javascript' }),
    );
    try {
      return await this.launch(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  private launch(url: string): Promise<Worker> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(url, { type: 'module' });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<WorkerEvent<Partial, Result>>) => {
        if (event.data.type === 'ready') resolve(worker);
        else this.receive(event.data);
      };
      worker.onerror = (event) => {
        const error = new Error(event.message || 'The analysis engine could not be loaded');
        reject(error);
        this.stop(error);
      };
    });
  }

  private receive(event: Exclude<WorkerEvent<Partial, Result>, { type: 'ready' }>) {
    const run = this.pending.get(event.id);
    if (!run) return;
    if (event.type === 'progress') run.onProgress?.(event.stage, event.done, event.total);
    else if (event.type === 'partial') run.onPartial?.(event.value);
    else {
      this.pending.delete(event.id);
      if (event.type === 'complete') run.resolve(event.value);
      else run.reject(new Error(event.message));
    }
  }

  async run(payload: Payload, options: RunOptions<Partial> = {}): Promise<Result> {
    const { signal } = options;
    if (signal?.aborted) throw abortError();
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => {
        this.stop(abortError());
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    const work = async () => {
      const worker = this.worker ?? (await this.start());
      return new Promise<Result>((resolve, reject) => {
        const id = this.nextId++;
        this.pending.set(id, { ...options, resolve, reject });
        worker.postMessage({ id, payload } satisfies WorkerRequest<Payload>, options.transfer ?? []);
      });
    };
    try {
      return await Promise.race([work(), aborted]);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private stop(reason: unknown) {
    this.worker?.terminate();
    this.worker = null;
    for (const run of this.pending.values()) run.reject(reason);
    this.pending.clear();
  }

  /** Ends the worker and frees its memory, including any model it loaded. */
  dispose() {
    this.stop(abortError());
  }
}
