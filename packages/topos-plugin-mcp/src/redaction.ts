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
      redact(key),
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
      ...(server.args ?? []),
      ...Object.values(server.env ?? {}).flatMap((value) => resolvedSecret(value, environment)),
    ];
  }
  const credentials = [
    ...Object.values(server.headers ?? {}),
    ...(server.bearer === undefined ? [] : [server.bearer]),
  ].flatMap((value) => resolvedSecret(value, environment));
  return [...urlSecretValues(server.url), ...credentials];
}

function urlSecretValues(raw: string): string[] {
  try {
    const url = new URL(raw);
    return [
      raw,
      ...(url.username === '' ? [] : [decodeURIComponent(url.username)]),
      ...(url.password === '' ? [] : [decodeURIComponent(url.password)]),
      ...[...url.searchParams.values()],
    ];
  } catch {
    return [raw];
  }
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
