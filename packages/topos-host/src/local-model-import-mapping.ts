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
        return {
          exportId: modelId,
          channelRef: id,
          displayName: typeof label === 'string' ? label : modelId,
          remoteModelId: modelId,
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text'],
          defaults: { purpose: 'chat' },
        };
      }),
      credentials: { [id]: key },
    },
  };
}
