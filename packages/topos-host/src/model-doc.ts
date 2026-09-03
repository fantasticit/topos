/** 模型配置文档的宿主侧读写与运行时解析。管理 RPC 在 `model-rpc.ts`。 */
import {
  currentModelProfile,
  listModelChannels,
  listModelProfiles,
  mutateSystemConfig,
  readSystemConfig,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
  type DocStore,
  type ListedModelChannel,
  type ListedModelProfile,
  type ModelProfile,
  type ModelProfileDoc,
  type ResolvedModelProfile,
} from '@topos/core';

import { HostError } from './errors.js';
import { CAPABILITY_BLOCKS } from './host-capabilities.js';

export { listModelProfiles as listProfiles } from '@topos/core';

export async function readModelDoc(docs: DocStore): Promise<ModelProfileDoc> {
  return (await readSystemConfig(docs)).models;
}

export async function writeModelDoc(docs: DocStore, doc: ModelProfileDoc): Promise<void> {
  await mutateSystemConfig(docs, (config) => ({
    config: { ...config, models: doc },
    result: undefined,
  }));
}

/**
 * 把模型文档的「读 → 改 → 写」交给系统配置的统一临界区。模型、MCP 与工作区登记
 * 共用同一份 `config.json`，因此不能在各模块内分别排队。
 */
export async function mutateModelDoc<Result>(
  docs: DocStore,
  mutate: (doc: ModelProfileDoc) => { readonly doc: ModelProfileDoc; readonly result: Result },
): Promise<Result> {
  return mutateSystemConfig(docs, (config) => {
    const changed = mutate(config.models);
    return { config: { ...config, models: changed.doc }, result: changed.result };
  });
}

export function hasSecret(listed: readonly (ListedModelChannel | ListedModelProfile)[]): boolean {
  return listed.some((entry) => typeof (entry as { apiKey?: unknown }).apiKey === 'string');
}

function referencesOf(doc: ModelProfileDoc, profileId: string): readonly string[] {
  const references: string[] = [];
  if (doc.currentId === profileId) {
    references.push('默认对话模型');
  }
  for (const block of CAPABILITY_BLOCKS) {
    for (const slot of block.models ?? []) {
      if (doc.bindings[slot.key] === profileId) {
        references.push(slot.label);
      }
    }
  }
  return references;
}

/** 列表响应只暴露渠道密钥状态，并为每个模型附上用户可读的引用位置。 */
export async function listModelsFor(docs: DocStore) {
  const doc = await readModelDoc(docs);
  return {
    currentId: doc.currentId,
    channels: listModelChannels(doc),
    profiles: listModelProfiles(doc).map((profile) => ({
      ...profile,
      references: referencesOf(doc, profile.id),
    })),
  };
}

export function selectProfile(doc: ModelProfileDoc, profileId: string): ModelProfileDoc {
  const next = selectModelProfile(doc, profileId);
  if (next === null) {
    throw new HostError(
      'MODEL_INCOMPATIBLE',
      '该模型不存在，或不具备文本对话所需的用途与模态。请在「设置 → 模型」中选择兼容的对话模型。',
      { rpcCode: -32602 },
    );
  }
  return next;
}

export function currentTransportParts(doc: ModelProfileDoc): {
  readonly profile: ResolvedModelProfile;
  readonly apiKey: string;
} {
  const current = currentModelProfile(doc);
  if (current === null) {
    throw new HostError(
      'MODEL_NOT_CONFIGURED',
      '尚未配置可用的默认对话模型。请在「设置 → 模型」中添加渠道与模型，并明确选择默认模型。',
      { rpcCode: -32003 },
    );
  }
  return current;
}

export async function selectModelFor(docs: DocStore, profileId: string) {
  return mutateModelDoc(docs, (doc) => {
    const next = selectProfile(doc, profileId);
    return { doc: next, result: { currentId: next.currentId } };
  });
}

export async function transportPartsFor(
  docs: DocStore,
  profileId?: string,
): Promise<ReturnType<typeof currentTransportParts>> {
  const doc = await readModelDoc(docs);
  if (profileId === undefined) {
    return currentTransportParts(doc);
  }
  const profile = doc.profiles.find((one) => one.id === profileId);
  if (profile?.purpose === 'unclassified') {
    /*
     * 旧会话与定时任务都会持久化当时的模型 id，其中后者可能不是全局默认值。迁移后这些
     * 既有引用必须照旧可跑；新的选择入口仍由 `selectProfile` 拒绝待分类模型。
     */
    return currentTransportParts({ ...doc, currentId: profileId });
  }
  return currentTransportParts(selectProfile(doc, profileId));
}

/**
 * 保留给宿主内部测试与旧嵌入方的窄兼容入口；JSON-RPC 已不再暴露单层 `model.upsert`。
 * 新代码必须先保存渠道，再走 `model.profile.create-many` / `model.profile.update`。
 */
export interface LegacyHostModelProfile {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly fillUsage: readonly string[];
  readonly contextWindow?: number | undefined;
  readonly rpmLimit?: number | undefined;
  readonly usageScope?: 'cache-included' | 'cache-excluded' | undefined;
}

function isLegacyProfile(
  profile: ModelProfile | LegacyHostModelProfile,
): profile is LegacyHostModelProfile {
  return 'baseUrl' in profile;
}

export async function upsertModelFor(
  docs: DocStore,
  input: ModelProfile | LegacyHostModelProfile,
  apiKey: string | undefined,
): Promise<{ id: string }> {
  return mutateModelDoc(docs, (current) => {
    let doc = current;
    let profile: ModelProfile;
    if (isLegacyProfile(input)) {
      const channelId = `legacy-${input.id}`;
      const existingChannel = doc.channels.find((channel) => channel.id === channelId);
      const channelDisplayName = doc.channels.some(
        (channel) =>
          channel.id !== channelId && channel.displayName.trim() === input.displayName.trim(),
      )
        ? `${input.displayName} (${input.id})`
        : input.displayName;
      doc = upsertModelChannel(
        doc,
        {
          id: channelId,
          displayName: channelDisplayName,
          protocol: 'openai-compatible',
          baseUrl: input.baseUrl,
          auth: legacyAuthOf(existingChannel?.auth, apiKey),
        },
        apiKey,
      );
      profile = {
        id: input.id,
        channelId,
        displayName: input.displayName,
        remoteModelId: input.model,
        purpose: 'chat',
        inputModalities: ['text'],
        outputModalities: ['text'],
        defaults: { purpose: 'chat' },
        fillUsage: input.fillUsage,
        ...(input.contextWindow === undefined ? {} : { contextWindow: input.contextWindow }),
        ...(input.rpmLimit === undefined ? {} : { rpmLimit: input.rpmLimit }),
        ...(input.usageScope === undefined ? {} : { usageScope: input.usageScope }),
      };
    } else {
      profile = input;
    }
    return {
      doc: upsertModelProfile(doc, profile),
      result: { id: profile.id },
    };
  });
}

function legacyAuthOf(
  existing: 'bearer' | 'none' | undefined,
  apiKey: string | undefined,
): 'bearer' | 'none' {
  if (apiKey === undefined) {
    return existing ?? 'none';
  }
  return apiKey === '' ? 'none' : 'bearer';
}
