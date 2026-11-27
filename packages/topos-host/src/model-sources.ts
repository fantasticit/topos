import { listModelChannels, type ModelProfileDoc } from '@topos/core';

/** 调用时捕获来源身份，历史记录禁止拿当前档案反填。供用量事实 owner 消费。 */
export function modelSourceSnapshot(
  doc: ModelProfileDoc,
  profileId: string,
): { readonly sourceKey: string; readonly sourceTitle: string } | null {
  const profile = doc.profiles.find((one) => one.id === profileId);
  const channel = doc.channels.find((one) => one.id === profile?.channelId);
  return channel === undefined ? null : { sourceKey: channel.id, sourceTitle: channel.displayName };
}

export function listModelSources(doc: ModelProfileDoc, order: readonly string[] = []) {
  const ids = [...new Set([...order, ...doc.channels.map((one) => one.id)])];
  const channels = listModelChannels(doc);
  return ids.flatMap((id) => {
    const channel = channels.find((one) => one.id === id);
    if (channel === undefined) {
      return [];
    }
    return [
      {
        channelId: id,
        sourceKey: id,
        sourceTitle: channel.displayName,
        displayName: channel.displayName,
        protocol: channel.protocol,
        providerId: channel.providerId,
        availability:
          channel.auth === 'bearer' && !channel.apiKeySet ? 'missing-credential' : 'configured',
        probe: 'not-tested',
      },
    ];
  });
}

export const MANAGED_SOURCE_STATUS = Object.freeze({
  status: 'not-connected',
  reason: 'service-unavailable',
  quota: null,
  models: Object.freeze([]),
  canAuthorize: false,
  canShare: false,
});
