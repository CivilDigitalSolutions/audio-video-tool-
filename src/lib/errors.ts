/** An error with a message that is safe and useful to show: what happened, then what to do next. */
export class UserError extends Error {
  readonly action: string;
  readonly code: string;
  constructor(code: string, what: string, action: string) {
    super(what);
    this.name = 'UserError';
    this.code = code;
    this.action = action;
  }
}

export const isAbort = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

export const abortError = () => new DOMException('Cancelled', 'AbortError');

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

export function toUserError(error: unknown, what: string, action: string): UserError {
  if (error instanceof UserError) return error;
  console.error(error);
  return new UserError('unexpected', what, action);
}
