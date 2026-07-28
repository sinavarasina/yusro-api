export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'AUDIO_NOT_AVAILABLE'
  | 'AUDIO_STORAGE_UNAVAILABLE'
  | 'DEPENDENCY_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;
  readonly expose: boolean;

  constructor(options: {
    code: ErrorCode;
    message: string;
    status: number;
    details?: Record<string, unknown> | undefined;
    expose?: boolean | undefined;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'AppError';
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.expose = options.expose ?? options.status < 500;
  }
}

export const badRequest = (message: string, details?: Record<string, unknown>): AppError =>
  new AppError({ code: 'BAD_REQUEST', message, status: 400, details });

export const unauthenticated = (
  message = 'Authentication is required.',
  cause?: unknown,
): AppError => new AppError({ code: 'UNAUTHENTICATED', message, status: 401, cause });

export const forbidden = (message = 'You are not allowed to perform this action.'): AppError =>
  new AppError({ code: 'FORBIDDEN', message, status: 403 });

export const notFound = (message: string): AppError =>
  new AppError({ code: 'NOT_FOUND', message, status: 404 });

export const audioNotAvailable = (): AppError =>
  new AppError({
    code: 'AUDIO_NOT_AVAILABLE',
    message: 'Audio is not available.',
    status: 404,
  });

export const audioStorageUnavailable = (cause?: unknown): AppError =>
  new AppError({
    code: 'AUDIO_STORAGE_UNAVAILABLE',
    message: 'Audio storage is temporarily unavailable.',
    status: 503,
    expose: true,
    cause,
  });

export const conflict = (message: string): AppError =>
  new AppError({ code: 'CONFLICT', message, status: 409 });

export const rateLimited = (retryAfterSeconds: number): AppError =>
  new AppError({
    code: 'RATE_LIMITED',
    message: 'Too many requests. Try again later.',
    status: 429,
    details: { retryAfterSeconds },
  });

export const dependencyUnavailable = (message: string, cause?: unknown): AppError =>
  new AppError({
    code: 'DEPENDENCY_UNAVAILABLE',
    message,
    status: 503,
    expose: true,
    cause,
  });
