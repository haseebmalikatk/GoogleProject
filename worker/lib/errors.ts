import type { ApiErrorCode, ApiErrorPayload } from '../../shared/contracts';

export class AppError extends Error {
  public readonly code: ApiErrorCode;
  public readonly status: number;
  public readonly retryable: boolean;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number,
    retryable = false,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }

  public toPayload(): ApiErrorPayload {
    return {
      ok: false,
      error: {
        code: this.code,
        message: this.message,
        ...(this.retryable ? { retryable: true } : {}),
      },
    };
  }
}

export function errorPayload(
  code: ApiErrorCode,
  message: string,
  retryable = false,
): ApiErrorPayload {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(retryable ? { retryable: true } : {}),
    },
  };
}
