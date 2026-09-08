export interface LarkMethod {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties?: Record<string, unknown>; required?: string[] };
  _meta: { access_tokens?: string[]; scopes?: string[]; required_scopes?: string[]; risk?: string };
}
const CONTROL = new Set([
  'auth',
  'config',
  'schema',
  'api',
  'event',
  'update',
  'completion',
  'skills',
  'install',
  'doctor',
  'help',
]);
const methodPath = (name: string): string[] => name.split(' ');
export function isBusinessMethod(method: LarkMethod): boolean {
  const path = methodPath(method.name);
  return (
    path.length === 3 &&
    path.every((part) => /^[a-z][a-z0-9_.]*$/u.test(part)) &&
    !CONTROL.has(path[0]!)
  );
}
export function authorizedMethods(
  methods: readonly LarkMethod[],
  scopes: readonly string[],
): LarkMethod[] {
  return methods.filter(
    (method) =>
      isBusinessMethod(method) &&
      method._meta.access_tokens?.includes('user') &&
      !method.inputSchema.properties?.file &&
      (method._meta.required_scopes ?? []).every((scope) => scopes.includes(scope)) &&
      (!method._meta.scopes?.length || method._meta.scopes.some((scope) => scopes.includes(scope))),
  );
}
export function businessArgs(method: LarkMethod, input: Record<string, unknown>): string[] {
  if (
    !isBusinessMethod(method) ||
    Object.keys(input).some((key) => !['params', 'data', 'yes'].includes(key))
  ) {
    throw new Error('此操作不属于已发现的飞书业务能力。');
  }
  const args = [...methodPath(method.name), '--as', 'user', '--format', 'json'];
  for (const key of ['params', 'data']) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('飞书业务参数必须为 JSON 对象。');
    }
    args.push(`--${key}`, JSON.stringify(value));
  }
  if (input.yes === true && method._meta.risk === 'high-risk-write') {
    args.push('--yes');
  }
  return args;
}
