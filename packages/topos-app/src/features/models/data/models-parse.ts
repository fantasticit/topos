import { validateThinking } from '@topos/core/thinking';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { asRows } from '@/shared/lib/parse-rows.js';

function thinkingConfigOf(raw: unknown) {
  if (raw === undefined) {
    return {};
  }
  try {
    return { thinking: validateThinking(raw) };
  } catch {
    return { thinkingInvalid: true };
  }
}

export function asModelDoc(value: unknown): {
  currentId: string | null;
  channels: ListedModelChannel[];
  profiles: ListedModel[];
} {
  if (typeof value !== 'object' || value === null) {
    return { currentId: null, channels: [], profiles: [] };
  }
  const doc = value as { currentId?: unknown; channels?: unknown; profiles?: unknown };
  return {
    currentId: typeof doc.currentId === 'string' ? doc.currentId : null,
    channels: asModelChannels(doc.channels),
    profiles: asRows(doc.profiles).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        id?: unknown;
        displayName?: unknown;
        channelId?: unknown;
        channelDisplayName?: unknown;
        remoteModelId?: unknown;
        purpose?: unknown;
        inputModalities?: unknown;
        outputModalities?: unknown;
        defaults?: unknown;
        thinking?: unknown;
        references?: unknown;
        available?: unknown;
        fillUsage?: unknown;
        contextWindow?: unknown;
        rpmLimit?: unknown;
        usageScope?: unknown;
      };
      if (
        typeof item.id !== 'string' ||
        typeof item.channelId !== 'string' ||
        typeof item.remoteModelId !== 'string'
      ) {
        return [];
      }
      const purpose =
        item.purpose === 'chat' ||
        item.purpose === 'embedding' ||
        item.purpose === 'rerank' ||
        item.purpose === 'image-generation' ||
        item.purpose === 'unclassified'
          ? item.purpose
          : 'unclassified';
      const modalities = (raw: unknown) =>
        (Array.isArray(raw) ? raw : []).filter(
          (entry): entry is 'text' | 'image' | 'audio' | 'video' =>
            entry === 'text' || entry === 'image' || entry === 'audio' || entry === 'video',
        );
      return [
        {
          id: item.id,
          channelId: item.channelId,
          displayName: typeof item.displayName === 'string' ? item.displayName : item.id,
          channelDisplayName:
            typeof item.channelDisplayName === 'string' ? item.channelDisplayName : '',
          remoteModelId: item.remoteModelId,
          ...thinkingConfigOf(item.thinking),
          purpose,
          inputModalities: modalities(item.inputModalities),
          outputModalities: modalities(item.outputModalities),
          defaults:
            typeof item.defaults === 'object' && item.defaults !== null
              ? (item.defaults as Record<string, unknown> & { purpose: string })
              : { purpose },
          references: Array.isArray(item.references)
            ? item.references.filter((entry): entry is string => typeof entry === 'string')
            : [],
          available: item.available !== false,
          /*
           * `upsertModelProfile` 是整条替换，因此这几项一个都不能在这里丢：丢掉就等于
           * 一次"改个密钥"把用户手配的东西清空，而屏幕上没有任何区别。
           *
           * `contextWindow` 与 `rpmLimit` 界面还真的编辑（表单里各占一格），它们
           * 读不回来的话那两格永远显示空白——而空白在保存时的语义正是"取消配置"。
           */
          ...(Array.isArray(item.fillUsage) ? { fillUsage: item.fillUsage as string[] } : {}),
          ...(typeof item.contextWindow === 'number' ? { contextWindow: item.contextWindow } : {}),
          ...(typeof item.rpmLimit === 'number' ? { rpmLimit: item.rpmLimit } : {}),
          ...(typeof item.usageScope === 'string' ? { usageScope: item.usageScope } : {}),
        },
      ];
    }),
  };
}

function asModelChannels(value: unknown): ListedModelChannel[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const channel = row as Record<string, unknown>;
    if (
      typeof channel.id !== 'string' ||
      typeof channel.displayName !== 'string' ||
      typeof channel.baseUrl !== 'string'
    ) {
      return [];
    }
    return [
      {
        id: channel.id,
        displayName: channel.displayName,
        ...(typeof channel.providerId === 'string' ? { providerId: channel.providerId } : {}),
        protocol: 'openai-compatible',
        baseUrl: channel.baseUrl,
        auth: channel.auth === 'none' ? 'none' : 'bearer',
        apiKeySet: channel.apiKeySet === true,
      },
    ];
  });
}
