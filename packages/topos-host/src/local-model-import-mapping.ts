import { isEndpointProtocol } from '@topos/core';

import type { EntriesMapping, LocalModelSource } from './local-model-import-schema.js';
import { record, safeEndpoint, text } from './model-management-values.js';

export function field(value: unknown, path: readonly string[]): unknown {
  let result = value;
  for (const key of path) {
    if (!result || typeof result !== 'object' || !Object.hasOwn(result, key)) {
      return undefined;
    }
    result = (result as Record<string, unknown>)[key];
  }
  return result;
}
function first(value: unknown, paths: readonly (readonly string[])[]) {
  return paths
    .map((path) => field(value, path))
    .find((item) => item !== undefined && item !== null);
}
function staticCredential(value: unknown, dynamic: readonly string[]): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    !dynamic.some((marker) => value.includes(marker))
  );
}
export function summary(source: LocalModelSource, documents: Record<string, unknown>) {
  const mapping = source.mapping;
  if (mapping?.kind !== 'summary') {
    return undefined;
  }
  const value = documents[mapping.file];
  const rawEndpoint = first(value, mapping.endpoint);
  const endpoint = rawEndpoint === undefined ? null : safeEndpoint(rawEndpoint);
  const models = mapping.models.flatMap((path) => {
    const model = field(value, path);
    return model === undefined ? [] : [text(model)];
  });
  const hasCredential = staticCredential(first(value, mapping.credential), mapping.dynamic);
  return { protocol: mapping.protocol, endpoint, models: [...new Set(models)], hasCredential };
}

/**
 * 摘要型来源在协议受支持、且端点与静态凭据都齐时，直接落成一份可导入的配置。
 * 端点缺省取声明里的 `defaultEndpoint`（客户端不写地址时自己用的那个）。
 * 凭据只取静态值：含动态标记的引用不当密钥。
 */
export function summaryConfig(source: LocalModelSource, documents: Record<string, unknown>) {
  const mapping = source.mapping;
  if (mapping?.kind !== 'summary' || !isEndpointProtocol(mapping.protocol)) {
    return undefined;
  }
  const value = documents[mapping.file];
  const index = mapping.credential.findIndex((path) => {
    const item = field(value, path);
    return item !== undefined && item !== null;
  });
  const key = index < 0 ? undefined : field(value, mapping.credential[index]!);
  const header = index < 0 ? undefined : mapping.credentialHeaders?.[index];
  const rawEndpoint = first(value, mapping.endpoint) ?? mapping.defaultEndpoint;
  if (!staticCredential(key, mapping.dynamic) || rawEndpoint === undefined) {
    return undefined;
  }
  const models = summary(source, documents)?.models ?? [];
  return {
    format: 'topos-model-config',
    version: { major: 1, minor: 0 },
    channels: [
      {
        exportId: source.id,
        displayName: source.label,
        protocol: mapping.protocol,
        baseUrl: safeEndpoint(rawEndpoint),
        auth: 'bearer',
        ...(header === undefined ? {} : { credentialHeader: header }),
      },
    ],
    profiles: models.map((modelId) => chatProfile(source.id, modelId, modelId)),
    credentials: { [source.id]: key },
  };
}

function chatProfile(channelRef: string, modelId: string, displayName: string) {
  return {
    exportId: modelId,
    channelRef,
    displayName,
    remoteModelId: modelId,
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
  };
}
export function entryConfig(
  id: string,
  raw: unknown,
  documents: Record<string, unknown>,
  mapping: EntriesMapping,
) {
  const provider = record(raw);
  if (field(provider, mapping.protocol.path) !== mapping.protocol.equals) {
    return { status: 'unsupported-protocol' as const };
  }
  const auth = mapping.auth;
  const authValue = auth ? field(documents[auth.file], [id]) : undefined;
  const fallback =
    auth && field(authValue, auth.type) === auth.equals ? field(authValue, auth.key) : undefined;
  const key = first(provider, mapping.credential) ?? fallback;
  if (!staticCredential(key, mapping.dynamic)) {
    return { status: 'needs-input' as const };
  }
  const models = record(field(provider, mapping.models) ?? {});
  const name = field(provider, mapping.name);
  return {
    status: 'ready' as const,
    config: {
      format: 'topos-model-config',
      version: { major: 1, minor: 0 },
      channels: [
        {
          exportId: id,
          displayName: typeof name === 'string' ? name : id,
          protocol: 'openai-compatible',
          baseUrl: safeEndpoint(first(provider, mapping.endpoint)),
          auth: 'bearer',
        },
      ],
      profiles: Object.entries(models).map(([modelId, value]) => {
        const label = field(record(value), mapping.modelName);
        return chatProfile(id, modelId, typeof label === 'string' ? label : modelId);
      }),
      credentials: { [id]: key },
    },
  };
}
