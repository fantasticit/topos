export class HostError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly rpcCode: number;

  constructor(
    code: string,
    message: string,
    options: { httpStatus?: number; rpcCode?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'HostError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? 400;
    this.rpcCode = options.rpcCode ?? -32000;
  }
}

export function isHostError(value: unknown): value is HostError {
  return value instanceof HostError;
}
