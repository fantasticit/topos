export class ArtifactControlError extends Error {
  readonly rpcCode: number;
  constructor(
    readonly code: string,
    message: string,
    options: { rpcCode?: number } = {},
  ) {
    super(message);
    this.name = 'ArtifactControlError';
    this.rpcCode = options.rpcCode ?? -32000;
  }
}
export function optionalString(
  params: Readonly<Record<string, unknown>>,
  field: string,
): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ArtifactControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, {
      rpcCode: -32602,
    });
  }
  return value;
}
export function requiredString(params: Readonly<Record<string, unknown>>, field: string): string {
  const value = optionalString(params, field);
  if (value === undefined) {
    throw new ArtifactControlError('INVALID_PARAMS', `${field} 不可缺省。`, { rpcCode: -32602 });
  }
  return value;
}
