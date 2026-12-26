/** The one message protocol shared by every worker. Cancelling terminates the worker. */
export interface WorkerRequest<Payload> {
  id: number;
  payload: Payload;
}

export type WorkerEvent<Partial, Result> =
  | { type: 'ready' }
  | { id: number; type: 'progress'; stage: string; done: number; total: number }
  | { id: number; type: 'partial'; value: Partial }
  | { id: number; type: 'complete'; value: Result }
  | { id: number; type: 'error'; message: string };

export interface JobContext<Partial> {
  progress: (stage: string, done: number, total: number) => void;
  partial: (value: Partial) => void;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (message: unknown) => void;
}

/** Runs inside a worker: answers each request using `handler`. */
export function serve<Payload, Partial, Result>(
  handler: (payload: Payload, context: JobContext<Partial>) => Promise<Result>,
) {
  const scope = globalThis as unknown as WorkerScope;
  const post = (event: WorkerEvent<Partial, Result>) => scope.postMessage(event);
  scope.onmessage = (event: MessageEvent<WorkerRequest<Payload>>) => {
    const { id, payload } = event.data;
    handler(payload, {
      progress: (stage, done, total) => post({ id, type: 'progress', stage, done, total }),
      partial: (value) => post({ id, type: 'partial', value }),
    }).then(
      (value) => post({ id, type: 'complete', value }),
      (error: unknown) => post({ id, type: 'error', message: error instanceof Error ? error.message : String(error) }),
    );
  };
  post({ type: 'ready' });
}
