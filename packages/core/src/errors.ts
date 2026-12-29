export type AnnotixErrorCode =
  | 'INVALID_ARGUMENT'
  | 'INVALID_STATE'
  | 'LOAD'
  | 'NOT_FOUND'
  | 'UNSUPPORTED';

/** Every error Annotix throws. `code` tells the cases apart. */
export class AnnotixError extends Error {
  readonly code: AnnotixErrorCode;

  constructor(code: AnnotixErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AnnotixError';
    this.code = code;
  }
}

/** Whether an error comes from Annotix, optionally with a given code. */
export function isAnnotixError(error: unknown, code?: AnnotixErrorCode): error is AnnotixError {
  return error instanceof AnnotixError && (code === undefined || error.code === code);
}
