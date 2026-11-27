import { isModelCompatible, MAIN_MODEL_REQUIREMENTS, type ModelProfileDoc } from '@topos/core';
import type { ModelConfigExchange, ExchangeChannel } from './model-exchange-codec.js';
import { modelError, record, strings, text } from './model-management-values.js';

export function matchingChannel(doc: ModelProfileDoc, incoming: ExchangeChannel, secret?: string) {
  return doc.channels.find(
    (one) =>
      one.protocol === incoming.protocol &&
      one.baseUrl === incoming.baseUrl &&
      one.auth === incoming.auth &&
      (one.providerId ?? 'custom') === (incoming.providerId ?? 'custom') &&
      (doc.channelSecrets[one.id] ?? '') === (secret ?? ''),
  );
}

export function previewExchangeItems(config: ModelConfigExchange, doc: ModelProfileDoc) {
  return config.channels.map((one) => {
    const existing = matchingChannel(doc, one, config.credentials[one.exportId]);
    const collision = doc.channels.some((channel) => channel.displayName === one.displayName);
    const missingCredential =
      one.auth === 'bearer' && config.credentials[one.exportId] === undefined;
    let action: 'skip' | 'create' | 'needs-input' = existing === undefined ? 'create' : 'skip';
    if (existing === undefined && (collision || missingCredential)) {
      action = 'needs-input';
    }
    const profiles = config.profiles.filter((profile) => profile.channelRef === one.exportId);
    return {
      itemId: one.exportId,
      sourceLabel: one.displayName,
      protocol: one.protocol,
      safeEndpoint: one.baseUrl,
      hasCredential: config.credentials[one.exportId] !== undefined,
      profileCount: profiles.length,
      profiles: profiles.map((profile) => ({
        itemId: profile.exportId,
        label: profile.displayName,
        purpose: profile.purpose,
        canBeDefault: !missingCredential && isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS),
      })),
      action,
      issues: [
        ...(existing === undefined && collision ? ['name-conflict'] : []),
        ...(missingCredential ? ['credential-required'] : []),
      ],
    };
  });
}

function subset(raw: unknown, allowed: readonly string[]): ReadonlySet<string> {
  const selected = raw === undefined ? allowed : strings(raw);
  if (selected.some((id) => !allowed.includes(id))) {
    return modelError('INVALID_PARAMS', '导入范围包含未预览的条目，请重新选择。');
  }
  return new Set(selected);
}

export function selectedExchange(
  config: ModelConfigExchange,
  options: Record<string, unknown>,
): ModelConfigExchange {
  const sources = subset(
    options.selectedChannelRefs,
    config.channels.map((one) => one.exportId),
  );
  const profiles = subset(
    options.selectedProfileRefs,
    config.profiles.map((one) => one.exportId),
  );
  return {
    ...config,
    channels: config.channels.filter((one) => sources.has(one.exportId)),
    profiles: config.profiles.filter(
      (one) => sources.has(one.channelRef) && profiles.has(one.exportId),
    ),
    credentials: Object.fromEntries(
      Object.entries(config.credentials).filter(([id]) => sources.has(id)),
    ),
  };
}

export function importedName(
  raw: unknown,
  id: string,
  original: string,
  existing: readonly string[],
): string {
  const names = record(raw ?? {});
  const value = Object.hasOwn(names, id) ? text(names[id]) : original;
  if (existing.includes(value)) {
    return modelError('MODEL_IMPORT_NAME_CONFLICT', '同名配置的内容不同，请设置独立名称后再导入。');
  }
  return value;
}
