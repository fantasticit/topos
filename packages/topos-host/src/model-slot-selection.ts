/**
 * 插件模型槽的「自动挑选」：槽没有显式绑定时，按槽声明的要求替它的 owner 挑一个模型。
 *
 * 宿主不认识任何用途名，只比对槽的 `requirements`。顺序：
 * 1. 槽已显式绑定且兼容 → 用它（用户明确选过）。
 * 2. 当前默认模型所在的来源优先，其余按「设置 → 模型」里来源的先后。
 * 3. 每个来源里先看已添加的模型档案；没有满足要求的，再看模型资料库对该来源已知的远端模型
 *    （资料库类型优先、名称规则兜底，判定规则只在 `@topos/model-catalog` 一处）。
 *
 * 本机客户端来源与要凭据却没填凭据的来源不参与。
 */
import {
  boundModelProfile,
  isModelCompatible,
  resolvedModelProfile,
  type ModelBindingSlot,
  type ModelChannel,
  type ModelProfile,
  type ModelProfileDoc,
  type ResolvedModelProfile,
} from '@topos/core';
import { providerModelIds, resolveModelFacts, type CatalogSnapshot } from '@topos/model-catalog';

import { catalogShapeOf } from './model-facts.js';

export interface SlotModelChoice {
  readonly binding: { readonly profile: ResolvedModelProfile; readonly apiKey: string };
  /** 来源的展示名，供 owner 告诉用户内容会发给谁。 */
  readonly sourceName: string;
}

function choiceOf(
  doc: ModelProfileDoc,
  binding: SlotModelChoice['binding'] | undefined,
): SlotModelChoice | undefined {
  const channel = doc.channels.find((one) => one.id === binding?.profile.channelId);
  return binding === undefined || channel === undefined
    ? undefined
    : { binding, sourceName: channel.displayName };
}

function orderedChannels(doc: ModelProfileDoc): readonly ModelChannel[] {
  const current = doc.profiles.find((one) => one.id === doc.currentId)?.channelId;
  return [
    ...doc.channels.filter((one) => one.id === current),
    ...doc.channels.filter((one) => one.id !== current),
  ];
}

function usable(doc: ModelProfileDoc, channel: ModelChannel): boolean {
  return (
    channel.protocol !== 'local-client' &&
    (channel.auth === 'none' || (doc.channelSecrets[channel.id] ?? '').trim() !== '')
  );
}

function configuredChoice(doc: ModelProfileDoc, channel: ModelChannel, slot: ModelBindingSlot) {
  const profile = doc.profiles.find(
    (one) => one.channelId === channel.id && isModelCompatible(one, slot.requirements),
  );
  return profile === undefined ? undefined : resolvedModelProfile(doc, profile.id);
}

function catalogChoice(
  doc: ModelProfileDoc,
  channel: ModelChannel,
  slot: ModelBindingSlot,
  slots: readonly ModelBindingSlot[],
  snapshot: CatalogSnapshot,
): SlotModelChoice['binding'] | undefined {
  const locator = { providerId: channel.providerId, baseUrl: channel.baseUrl };
  const ids =
    channel.provider?.catalog?.map((one) => one.id) ?? providerModelIds(snapshot, locator);
  for (const remoteModelId of ids) {
    const facts = resolveModelFacts(snapshot, { ...locator, remoteId: remoteModelId });
    const shape = catalogShapeOf(facts, slots);
    if (shape.purpose === undefined) {
      continue;
    }
    const profile: ModelProfile = {
      id: `${channel.id}/${remoteModelId}`,
      channelId: channel.id,
      displayName: remoteModelId,
      remoteModelId,
      purpose: shape.purpose,
      inputModalities: shape.inputModalities,
      outputModalities: shape.outputModalities,
      defaults: { purpose: shape.purpose },
      fillUsage: [],
    };
    if (isModelCompatible(profile, slot.requirements)) {
      return {
        profile: {
          ...profile,
          baseUrl: channel.baseUrl,
          auth: channel.auth,
          ...(channel.protocol === 'openai-compatible' ? {} : { protocol: channel.protocol }),
          ...(channel.providerId === undefined ? {} : { providerId: channel.providerId }),
        },
        apiKey: doc.channelSecrets[channel.id] ?? '',
      };
    }
  }
  return undefined;
}

export function chooseSlotModel(
  doc: ModelProfileDoc,
  slot: ModelBindingSlot,
  slots: readonly ModelBindingSlot[],
  snapshot: CatalogSnapshot,
): SlotModelChoice | undefined {
  const bound = boundModelProfile(doc, slot.key);
  if (bound !== undefined && isModelCompatible(bound.profile, slot.requirements)) {
    return choiceOf(doc, bound);
  }
  for (const channel of orderedChannels(doc)) {
    if (!usable(doc, channel)) {
      continue;
    }
    const binding =
      configuredChoice(doc, channel, slot) ?? catalogChoice(doc, channel, slot, slots, snapshot);
    if (binding !== undefined) {
      return choiceOf(doc, binding);
    }
  }
  return undefined;
}
