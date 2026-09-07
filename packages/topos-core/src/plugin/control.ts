export class ControlError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly rpcCode: number;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: string,
    message: string,
    options: {
      httpStatus?: number;
      rpcCode?: number;
      cause?: unknown;
      details?: Readonly<Record<string, unknown>>;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ControlError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? 400;
    this.rpcCode = options.rpcCode ?? -32000;
    this.details = options.details ?? {};
  }
}

export function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ControlError('INVALID_PARAMS', `${what} 必须是对象。`, { rpcCode: -32602 });
  }
  return value as Record<string, unknown>;
}
export function requiredString(params: Record<string, unknown>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}
export interface ControlContribution<Context> {
  readonly methods: readonly string[];
  readonly handle: (
    context: Context,
    method: string,
    params: Record<string, unknown>,
  ) => Promise<unknown>;
}
