import type { McpSecretValue, McpServerConfig } from './types.js';

export interface McpRedactor {
  text(value: string): string;
  value(value: unknown): unknown;
  containsSecretBytes(value: Uint8Array): boolean;
}

/** 一台服务器一份遮罩器；长秘密先替换，避免短秘密把长秘密切碎后漏出残片。 */
export function createMcpRedactor(
  server: McpServerConfig,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): McpRedactor {
  const secrets = secretValuesOf(server, environment)
    .filter((value) => value !== '')
    .sort((left, right) => right.length - left.length);
  const text = (value: string): string =>
    secrets.reduce((current, secret) => current.replaceAll(secret, '[已遮罩]'), value);
  const encoded = secrets.map((secret) => Buffer.from(secret, 'utf8'));
  return {
    text,
    value: (raw) => redactValue(raw, text),
    containsSecretBytes: (raw) => {
      const content = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
      return encoded.some((secret) => content.includes(secret));
    },
  };
}

function redactValue(raw: unknown, redact: (value: string) => string): unknown {
  if (typeof raw === 'string') {
    return redact(raw);
  }
  if (Array.isArray(raw)) {
    return raw.map((item) => redactValue(item, redact));
  }
  if (typeof raw !== 'object' || raw === null) {
    return raw;
  }
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).map(([key, value]) => [
      key,
      redactValue(value, redact),
    ]),
  );
}

function secretValuesOf(
  server: McpServerConfig,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): string[] {
  if (server.transport === 'stdio') {
    return [
      ...argumentSecretValues(server.args ?? []),
      ...Object.values(server.env ?? {}).flatMap((value) => resolvedSecret(value, environment)),
    ];
  }
  const credentials = [
    ...Object.values(server.headers ?? {}),
    ...(server.bearer === undefined ? [] : [server.bearer]),
  ].flatMap((value) => resolvedSecret(value, environment));
  return [...urlSecretValues(server.url), ...credentials];
}

const SECRET_NAME = /(?:api[-_]?key|auth|credential|password|passwd|secret|token)/i;
const MIN_INFERRED_SECRET_LENGTH = 8;

/**
 * `args` 本身不是秘密类型，不能把端口、文件名等每个值都拿去做全局替换。
 * 这里只识别明确的凭据选项；控制面仍整段隐藏 args，因此不会把原值列出来。
 */
function argumentSecretValues(args: readonly string[]): string[] {
  const secrets: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const current = args[index] ?? '';
    const separator = current.indexOf('=');
    if (separator > 0 && isSecretOption(current.slice(0, separator))) {
      secrets.push(...inferredSecret(current.slice(separator + 1)));
      continue;
    }
    if (isSecretOption(current)) {
      secrets.push(...inferredSecret(args[index + 1] ?? ''));
      index += 1;
    }
  }
  return secrets;
}

function isSecretOption(value: string): boolean {
  return value.startsWith('-') && SECRET_NAME.test(value);
}

function urlSecretValues(raw: string): string[] {
  try {
    const url = new URL(raw);
    return [
      ...inferredSecret(decodeURIComponent(url.username)),
      ...inferredSecret(decodeURIComponent(url.password)),
      ...[...url.searchParams.entries()].flatMap(([name, value]) =>
        SECRET_NAME.test(name) ? inferredSecret(value) : [],
      ),
    ];
  } catch {
    return [];
  }
}

function inferredSecret(value: string): string[] {
  return value.length >= MIN_INFERRED_SECRET_LENGTH ? [value] : [];
}

function resolvedSecret(
  value: McpSecretValue,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): string[] {
  if (value.source === 'literal') {
    return [value.value];
  }
  const resolved = (environment ?? process.env)[value.name];
  return resolved === undefined ? [] : [resolved];
}
