import { randomUUID } from 'node:crypto';
import { upsertModelChannel, upsertModelProfile, type ModelProfileDoc } from '@topos/core';

export interface ProviderSource {
  readonly kind: string;
  readonly ownerId: string;
  readonly baseUrl: string;
  readonly transportBaseUrl: string;
  readonly displayName: string;
  readonly apiKey?: string;
}
export interface ProviderModel {
  readonly id: string;
  readonly displayName?: string;
  readonly size?: number;
  readonly purpose?: 'chat' | 'embedding' | 'unclassified';
}

export function normalizedProviderUrl(value: string): string {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('服务地址无效，请填写 HTTP 地址。');
  }
  if (url.hostname === 'localhost') {
    url.hostname = '127.0.0.1';
  }
  return url.toString().replace(/\/+$/u, '');
}
export function providerIdentity(kind: string, baseUrl: string) {
  return `${kind}:${normalizedProviderUrl(baseUrl)}`;
}

/** 一次纯变换保留旧档案身份；调用者在统一系统配置临界区内提交。 */
export function mergeProviderModels(
  doc: ModelProfileDoc,
  source: ProviderSource,
  models: readonly ProviderModel[],
  migrate = false,
  catalogRead = true,
) {
  const baseUrl = normalizedProviderUrl(source.baseUrl);
  const transport = normalizedProviderUrl(source.transportBaseUrl);
  const matches = doc.channels.filter((one) =>
    one.provider?.kind === source.kind
      ? normalizedProviderUrl(one.provider.baseUrl) === baseUrl
      : (one.providerId === source.kind ||
          one.providerId === 'custom' ||
          one.providerId === undefined) &&
        one.protocol === 'openai-compatible' &&
        [baseUrl, transport].includes(normalizedProviderUrl(one.baseUrl)),
  );
  const chosen =
    matches.find((one) =>
      doc.profiles.some((profile) => profile.channelId === one.id && profile.id === doc.currentId),
    ) ?? matches[0];
  const id = chosen?.id ?? randomUUID();
  const mergedIds = new Set(matches.map((one) => one.id));
  const channelSecrets = { ...doc.channelSecrets };
  for (const old of mergedIds) {
    if (old !== id) {
      delete channelSecrets[old];
    }
  }
  let next: ModelProfileDoc = {
    ...doc,
    channelSecrets,
    channels: doc.channels.filter((one) => !mergedIds.has(one.id)),
    profiles: doc.profiles.map((one) =>
      mergedIds.has(one.channelId) ? { ...one, channelId: id } : one,
    ),
  };
  next = upsertModelChannel(
    next,
    {
      id,
      displayName: chosen?.displayName ?? source.displayName,
      providerId: source.kind,
      protocol: 'openai-compatible',
      baseUrl: transport,
      auth: source.apiKey === undefined ? (chosen?.auth ?? 'none') : 'bearer',
      provider: {
        kind: source.kind,
        ownerId: source.ownerId,
        baseUrl,
        ...(catalogRead
          ? {
              catalog: models.map((one) => ({
                id: one.id,
                ...(one.displayName === undefined ? {} : { displayName: one.displayName }),
              })),
            }
          : {}),
      },
    },
    source.apiKey,
  );
  for (const model of models) {
    if (model.purpose === undefined || model.purpose === 'unclassified') {
      continue;
    }
    if (next.profiles.some((one) => one.channelId === id && one.remoteModelId === model.id)) {
      continue;
    }
    next = upsertModelProfile(next, {
      id: randomUUID(),
      channelId: id,
      displayName: model.displayName ?? model.id,
      remoteModelId: model.id,
      purpose: model.purpose ?? 'unclassified',
      inputModalities: ['text'],
      outputModalities: ['text'],
      defaults: { purpose: model.purpose ?? 'unclassified' },
      fillUsage: [],
    });
  }
  const identity = providerIdentity(source.kind, baseUrl);
  if (migrate) {
    next = {
      ...next,
      providerMigrations: [...new Set([...(next.providerMigrations ?? []), identity])],
    };
  }
  return { doc: next, id };
}
