export type AnnotixErrorCode =
  | 'INVALID_ARGUMENT'
  | 'INVALID_STATE'
  | 'LOAD'
  | 'NOT_FOUND'
  | 'UNSUPPORTED';

export class AnnotixError extends Error {
  readonly code: AnnotixErrorCode;

  constructor(code: AnnotixErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AnnotixError';
    this.code = code;
  }
}

export function isAnnotixError(error: unknown, code?: AnnotixErrorCode): error is AnnotixError {
  return error instanceof AnnotixError && (code === undefined || error.code === code);
}
