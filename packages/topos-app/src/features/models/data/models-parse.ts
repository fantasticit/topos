import { validateThinking } from '@topos/core/thinking';
import {
  type ListedModel,
  type ListedModelChannel,
  type ModelKnowledge,
  type ModelSuggestion,
} from '@/platform/host/contracts/model-listings.js';
import {
  factSourcesOf,
  modalitiesOf,
  thinkingFactsOf,
} from '@/features/models/model/model-catalog.js';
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

function numberField(key: string, value: unknown): Record<string, number> {
  return typeof value === 'number' ? { [key]: value } : {};
}

function stringField(key: string, value: unknown): Record<string, string> {
  return typeof value === 'string' ? { [key]: value } : {};
}

/**
 * 档案的 `knowledge` 必须读得回来：`upsertModelProfile` 是整条替换，这里丢掉就等于一次
 * 改名把资料清空，而屏幕上要到下一次打开才看得出来。
 */
export function knowledgeOf(raw: unknown): ModelKnowledge | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const value = raw as Record<string, unknown>;
  const thinking = thinkingFactsOf(value.thinking);
  return {
    ...numberField('maxOutputTokens', value.maxOutputTokens),
    ...numberField('dimensions', value.dimensions),
    ...(typeof value.toolCalls === 'boolean' ? { toolCalls: value.toolCalls } : {}),
    ...(thinking === undefined ? {} : { thinking }),
    ...stringField('displayName', value.displayName),
    ...stringField('releaseDate', value.releaseDate),
    ...stringField('catalogVersion', value.catalogVersion),
    ...(Array.isArray(value.dismissed)
      ? { dismissed: value.dismissed.filter((field) => typeof field === 'string') }
      : {}),
    sources: factSourcesOf(value.sources),
  };
}

function suggestionOf(raw: unknown): ModelSuggestion | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const value = raw as Record<string, unknown>;
  const knowledge = knowledgeOf(value.knowledge);
  const thinking = value.thinking === undefined ? {} : thinkingConfigOf(value.thinking);
  return {
    ...stringField('purpose', value.purpose),
    ...(Array.isArray(value.inputModalities)
      ? { inputModalities: modalitiesOf(value.inputModalities) }
      : {}),
    ...(Array.isArray(value.outputModalities)
      ? { outputModalities: modalitiesOf(value.outputModalities) }
      : {}),
    ...numberField('contextWindow', value.contextWindow),
    ...('thinking' in thinking ? { thinking: thinking.thinking } : {}),
    ...(knowledge === undefined ? {} : { knowledge }),
    sources: factSourcesOf(value.sources),
  };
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
        interactiveOnly?: unknown;
        fillUsage?: unknown;
        contextWindow?: unknown;
        rpmLimit?: unknown;
        usageScope?: unknown;
        knowledge?: unknown;
        suggestion?: unknown;
      };
      if (
        typeof item.id !== 'string' ||
        typeof item.channelId !== 'string' ||
        typeof item.remoteModelId !== 'string'
      ) {
        return [];
      }
      const purpose =
        typeof item.purpose === 'string' && item.purpose.trim() !== ''
          ? item.purpose
          : 'unclassified';
      const knowledge = knowledgeOf(item.knowledge);
      const suggestion = suggestionOf(item.suggestion);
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
          inputModalities: modalitiesOf(item.inputModalities),
          outputModalities: modalitiesOf(item.outputModalities),
          defaults:
            typeof item.defaults === 'object' && item.defaults !== null
              ? (item.defaults as Record<string, unknown> & { purpose: string })
              : { purpose },
          references: Array.isArray(item.references)
            ? item.references.filter((entry): entry is string => typeof entry === 'string')
            : [],
          available: item.available !== false,
          ...(item.interactiveOnly === true ? { interactiveOnly: true } : {}),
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
          ...(knowledge === undefined ? {} : { knowledge }),
          ...(suggestion === undefined ? {} : { suggestion }),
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
        ...(providerMetadata(channel.provider) === undefined
          ? {}
          : { provider: providerMetadata(channel.provider)! }),
        ...(typeof channel.providerAvailable === 'boolean'
          ? { providerAvailable: channel.providerAvailable }
          : {}),
        displayName: channel.displayName,
        ...(typeof channel.providerId === 'string' ? { providerId: channel.providerId } : {}),
        protocol:
          channel.protocol === 'local-client' || channel.protocol === 'anthropic-messages'
            ? channel.protocol
            : 'openai-compatible',
        baseUrl: channel.baseUrl,
        auth: channel.auth === 'none' ? 'none' : 'bearer',
        apiKeySet: channel.apiKeySet === true,
        ...connectionOf(channel.connection),
      },
    ];
  });
}

function connectionOf(raw: unknown): Pick<ListedModelChannel, 'connection'> {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  const { status, category } = raw as Record<string, unknown>;
  return status === 'connected' || status === 'failed'
    ? { connection: { status, ...(typeof category === 'string' ? { category } : {}) } }
    : {};
}

function providerMetadata(raw: unknown): ListedModelChannel['provider'] {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const value = raw as Record<string, unknown>;
  return typeof value.kind === 'string' &&
    typeof value.ownerId === 'string' &&
    typeof value.baseUrl === 'string'
    ? {
        kind: value.kind,
        ownerId: value.ownerId,
        baseUrl: value.baseUrl,
        ...(Array.isArray(value.catalog)
          ? {
              catalog: value.catalog
                .filter((one) => typeof one?.id === 'string')
                .map((one) => ({
                  id: one.id,
                  ...(typeof one.displayName === 'string' ? { displayName: one.displayName } : {}),
                })),
            }
          : {}),
      }
    : undefined;
}
