/** 用户级模型渠道、模型配置与能力绑定。密钥只存在渠道级，任何列表接口都不得返回原文。 */
import { validateThinking } from '../model/thinking.js';

export const MODEL_PURPOSES = [
  'chat',
  'embedding',
  'rerank',
  'image-generation',
  'unclassified',
] as const;
export type ModelPurpose = (typeof MODEL_PURPOSES)[number];

export const MODEL_MODALITIES = ['text', 'image', 'audio', 'video'] as const;
export type ModelModality = (typeof MODEL_MODALITIES)[number];

export interface ModelChannel {
  readonly id: string;
  readonly displayName: string;
  readonly providerId?: string | undefined;
  readonly protocol: 'openai-compatible';
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
}

export interface ChatModelDefaults {
  readonly purpose: 'chat';
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
}

export interface EmbeddingModelDefaults {
  readonly purpose: 'embedding';
  readonly dimensions?: number | undefined;
}

export interface ImageGenerationModelDefaults {
  readonly purpose: 'image-generation';
  readonly defaultSize?: string | undefined;
}

export interface RerankModelDefaults {
  readonly purpose: 'rerank';
}

/** 仅供 v1 配置迁移；新建或重新选择时均不接受。 */
export interface UnclassifiedModelDefaults {
  readonly purpose: 'unclassified';
}

export type ModelDefaults =
  | ChatModelDefaults
  | EmbeddingModelDefaults
  | ImageGenerationModelDefaults
  | RerankModelDefaults
  | UnclassifiedModelDefaults;

export interface ModelProfile {
  readonly thinking?: import('../protocol/thinking.js').ThinkingConfig;
  readonly id: string;
  readonly channelId: string;
  /** 渠道内唯一、给用户看的配置别名。 */
  readonly displayName: string;
  /** 远端目录中的模型标识，原样传给协议适配器。 */
  readonly remoteModelId: string;
  readonly purpose: ModelPurpose;
  readonly inputModalities: readonly ModelModality[];
  readonly outputModalities: readonly ModelModality[];
  readonly defaults: ModelDefaults;
  /** 仅供 v1 冲突用途迁移，确保既有生图绑定仍走升级前的协议端点。 */
  readonly legacyImageGenerationRoute?: 'chat' | 'images' | undefined;
  readonly fillUsage: readonly string[];
  readonly contextWindow?: number | undefined;
  readonly rpmLimit?: number | undefined;
  readonly usageScope?: 'cache-included' | 'cache-excluded' | undefined;
}

export interface ResolvedModelProfile extends ModelProfile {
  readonly baseUrl: string;
  readonly auth: ModelChannel['auth'];
  readonly providerId?: string | undefined;
}

export interface ModelRequirement {
  readonly purpose: Exclude<ModelPurpose, 'unclassified'>;
  readonly inputModalities?: readonly ModelModality[] | undefined;
  readonly outputModalities?: readonly ModelModality[] | undefined;
}

export interface ModelBindingRequirements {
  /** 满足其中任一项即可。 */
  readonly anyOf: readonly ModelRequirement[];
}

export interface ModelBindingSlot {
  readonly key: string;
  readonly label: string;
  readonly requirements: ModelBindingRequirements;
  readonly optional?: boolean | undefined;
  readonly hint?: string | undefined;
}

export interface ModelProfileDoc {
  readonly currentId: string | null;
  readonly bindings: Readonly<Record<string, string>>;
  readonly channels: readonly ModelChannel[];
  readonly profiles: readonly ModelProfile[];
  /** 渠道 id → 密钥。 */
  readonly channelSecrets: Readonly<Record<string, string>>;
}

export interface ListedModelChannel extends ModelChannel {
  readonly apiKeySet: boolean;
}

export interface ListedModelProfile extends ModelProfile {
  readonly channelDisplayName: string;
  /** 渠道存在，且 Bearer 渠道已配置非空凭据。 */
  readonly available: boolean;
}

export interface ModelRemovalImpact {
  readonly profileIds: readonly string[];
  readonly clearedCurrent: boolean;
  readonly clearedBindings: readonly string[];
}

export interface ChannelRemovalImpact extends ModelRemovalImpact {
  readonly channelId: string;
}

export const MAIN_MODEL_REQUIREMENTS: ModelBindingRequirements = Object.freeze({
  anyOf: Object.freeze([
    Object.freeze({
      purpose: 'chat' as const,
      inputModalities: Object.freeze(['text'] as const),
      outputModalities: Object.freeze(['text'] as const),
    }),
  ]),
});

export const EMPTY_MODEL_DOC: ModelProfileDoc = Object.freeze({
  currentId: null,
  bindings: Object.freeze({}),
  channels: Object.freeze([]),
  profiles: Object.freeze([]),
  channelSecrets: Object.freeze({}),
});

function nonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function requireNonEmpty(value: string, label: string): void {
  if (!nonEmpty(value)) {
    throw new TypeError(`${label}不能为空。`);
  }
}

function requirePositiveInteger(value: number | undefined, label: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
    throw new TypeError(`${label}必须是正整数。`);
  }
}

function validateDefaults(profile: ModelProfile): void {
  if (profile.defaults.purpose !== profile.purpose) {
    throw new TypeError('模型用途与默认参数类型不一致。');
  }
  if (profile.defaults.purpose === 'chat') {
    const { temperature, topP, maxOutputTokens } = profile.defaults;
    if (temperature !== undefined && (temperature < 0 || temperature > 2)) {
      throw new TypeError('temperature 必须介于 0 与 2 之间。');
    }
    if (topP !== undefined && (topP < 0 || topP > 1)) {
      throw new TypeError('topP 必须介于 0 与 1 之间。');
    }
    requirePositiveInteger(maxOutputTokens, 'maxOutputTokens');
  }
  if (profile.defaults.purpose === 'embedding') {
    requirePositiveInteger(profile.defaults.dimensions, 'dimensions');
  }
  if (profile.defaults.purpose === 'image-generation') {
    const size = profile.defaults.defaultSize;
    if (size !== undefined) {
      requireNonEmpty(size, 'defaultSize');
    }
  }
}

export function validateModelChannel(channel: ModelChannel): void {
  requireNonEmpty(channel.id, '渠道 id');
  requireNonEmpty(channel.displayName, '渠道名称');
  requireNonEmpty(channel.baseUrl, '渠道端点');
  if (channel.protocol !== 'openai-compatible') {
    throw new TypeError('当前仅支持 OpenAI 兼容协议。');
  }
  let endpoint: URL;
  try {
    endpoint = new URL(channel.baseUrl);
  } catch {
    throw new TypeError('渠道端点必须是绝对 HTTP(S) URL。');
  }
  if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') {
    throw new TypeError('渠道端点必须是绝对 HTTP(S) URL。');
  }
}

export function validateModelProfile(profile: ModelProfile, allowUnclassified = false): void {
  requireNonEmpty(profile.id, '模型配置 id');
  requireNonEmpty(profile.channelId, '渠道 id');
  requireNonEmpty(profile.displayName, '模型配置别名');
  requireNonEmpty(profile.remoteModelId, '远端模型标识');
  if (!allowUnclassified && profile.purpose === 'unclassified') {
    throw new TypeError('新模型配置必须选择用途。');
  }
  if (profile.inputModalities.length === 0 || profile.outputModalities.length === 0) {
    throw new TypeError('输入和输出模态均至少选择一项。');
  }
  if (
    [...profile.inputModalities, ...profile.outputModalities].some(
      (value) => !(MODEL_MODALITIES as readonly string[]).includes(value),
    )
  ) {
    throw new TypeError('模型模态不受支持。');
  }
  if (
    profile.legacyImageGenerationRoute !== undefined &&
    profile.legacyImageGenerationRoute !== 'chat' &&
    profile.legacyImageGenerationRoute !== 'images'
  ) {
    throw new TypeError('旧生图端点类型不受支持。');
  }
  requirePositiveInteger(profile.contextWindow, 'contextWindow');
  requirePositiveInteger(profile.rpmLimit, 'rpmLimit');
  validateDefaults(profile);
  if (profile.thinking !== undefined) {
    if (profile.purpose !== 'chat') {
      throw new TypeError('思考设置仅适用于对话模型。请先将模型类型设为对话。');
    }
    validateThinking(profile.thinking);
  }
}

export function listModelChannels(doc: ModelProfileDoc): readonly ListedModelChannel[] {
  return doc.channels.map((channel) => ({
    ...channel,
    apiKeySet: nonEmpty(doc.channelSecrets[channel.id]),
  }));
}

export function listModelProfiles(doc: ModelProfileDoc): readonly ListedModelProfile[] {
  return doc.profiles.map((profile) => ({
    ...profile,
    channelDisplayName:
      doc.channels.find((channel) => channel.id === profile.channelId)?.displayName ?? '未知渠道',
    available: resolvedModelProfile(doc, profile.id) !== undefined,
  }));
}

export function upsertModelChannel(
  doc: ModelProfileDoc,
  channel: ModelChannel,
  apiKey: string | undefined,
): ModelProfileDoc {
  validateModelChannel(channel);
  if (
    doc.channels.some(
      (one) => one.id !== channel.id && one.displayName.trim() === channel.displayName.trim(),
    )
  ) {
    throw new TypeError('渠道名称已存在。');
  }
  const channelSecrets = { ...doc.channelSecrets };
  if (apiKey !== undefined) {
    channelSecrets[channel.id] = apiKey;
  }
  return {
    ...doc,
    channels: [...doc.channels.filter((one) => one.id !== channel.id), channel],
    channelSecrets,
  };
}

export function clearModelChannelSecret(doc: ModelProfileDoc, channelId: string): ModelProfileDoc {
  const channelSecrets = { ...doc.channelSecrets };
  delete channelSecrets[channelId];
  return { ...doc, channelSecrets };
}

export function upsertModelProfile(
  doc: ModelProfileDoc,
  profile: ModelProfile,
  _legacyApiKey?: string | undefined,
): ModelProfileDoc {
  validateModelProfile(profile);
  if (!doc.channels.some((channel) => channel.id === profile.channelId)) {
    throw new TypeError('模型配置引用的渠道不存在。');
  }
  if (
    doc.profiles.some(
      (one) =>
        one.id !== profile.id &&
        one.channelId === profile.channelId &&
        one.displayName.trim() === profile.displayName.trim(),
    )
  ) {
    throw new TypeError('同一渠道内的模型配置别名必须唯一。');
  }
  return {
    ...doc,
    profiles: [...doc.profiles.filter((one) => one.id !== profile.id), profile],
  };
}

function impactOf(doc: ModelProfileDoc, profileIds: ReadonlySet<string>): ModelRemovalImpact {
  return {
    profileIds: doc.profiles.filter((one) => profileIds.has(one.id)).map((one) => one.id),
    clearedCurrent: doc.currentId !== null && profileIds.has(doc.currentId),
    clearedBindings: Object.entries(doc.bindings)
      .filter(([, id]) => profileIds.has(id))
      .map(([key]) => key),
  };
}

function withoutProfiles(doc: ModelProfileDoc, ids: ReadonlySet<string>): ModelProfileDoc {
  return {
    ...doc,
    currentId: doc.currentId !== null && ids.has(doc.currentId) ? null : doc.currentId,
    bindings: Object.fromEntries(Object.entries(doc.bindings).filter(([, id]) => !ids.has(id))),
    profiles: doc.profiles.filter((one) => !ids.has(one.id)),
  };
}

export function removeModelProfileWithImpact(
  doc: ModelProfileDoc,
  profileId: string,
): { readonly doc: ModelProfileDoc; readonly impact: ModelRemovalImpact } {
  const ids = new Set([profileId]);
  return { doc: withoutProfiles(doc, ids), impact: impactOf(doc, ids) };
}

export function removeModelProfile(doc: ModelProfileDoc, profileId: string): ModelProfileDoc {
  return removeModelProfileWithImpact(doc, profileId).doc;
}

export function removeModelChannel(
  doc: ModelProfileDoc,
  channelId: string,
): { readonly doc: ModelProfileDoc; readonly impact: ChannelRemovalImpact } {
  const ids = new Set(
    doc.profiles.filter((profile) => profile.channelId === channelId).map((profile) => profile.id),
  );
  const channelSecrets = { ...doc.channelSecrets };
  delete channelSecrets[channelId];
  return {
    doc: {
      ...withoutProfiles(doc, ids),
      channels: doc.channels.filter((channel) => channel.id !== channelId),
      channelSecrets,
    },
    impact: { channelId, ...impactOf(doc, ids) },
  };
}

function includesAll(
  actual: readonly ModelModality[],
  required: readonly ModelModality[],
): boolean {
  return required.every((modality) => actual.includes(modality));
}

export function isModelCompatible(
  profile: ModelProfile,
  requirements: ModelBindingRequirements,
): boolean {
  if (profile.purpose === 'unclassified') {
    return false;
  }
  return requirements.anyOf.some(
    (requirement) =>
      profile.purpose === requirement.purpose &&
      includesAll(profile.inputModalities, requirement.inputModalities ?? []) &&
      includesAll(profile.outputModalities, requirement.outputModalities ?? []),
  );
}

export function selectModelProfile(
  doc: ModelProfileDoc,
  profileId: string,
): ModelProfileDoc | null {
  const profile = doc.profiles.find((one) => one.id === profileId);
  if (
    profile === undefined ||
    !isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS) ||
    resolvedModelProfile(doc, profileId) === undefined
  ) {
    return null;
  }
  return { ...doc, currentId: profileId };
}

function resolvedModelProfile(
  doc: ModelProfileDoc,
  profileId: string,
): { readonly profile: ResolvedModelProfile; readonly apiKey: string } | undefined {
  const profile = doc.profiles.find((one) => one.id === profileId);
  const channel = doc.channels.find((one) => one.id === profile?.channelId);
  if (profile === undefined || channel === undefined) {
    return undefined;
  }
  const apiKey = doc.channelSecrets[channel.id] ?? '';
  if (channel.auth === 'bearer' && !nonEmpty(apiKey)) {
    return undefined;
  }
  return {
    profile: {
      ...profile,
      baseUrl: channel.baseUrl,
      auth: channel.auth,
      ...(channel.providerId === undefined ? {} : { providerId: channel.providerId }),
    },
    apiKey,
  };
}

export function currentModelProfile(
  doc: ModelProfileDoc,
): { readonly profile: ResolvedModelProfile; readonly apiKey: string } | null {
  return doc.currentId === null ? null : (resolvedModelProfile(doc, doc.currentId) ?? null);
}

export function selectModelBinding(
  doc: ModelProfileDoc,
  key: string,
  profileId: string | null,
  requirements?: ModelBindingRequirements,
): ModelProfileDoc | null {
  const profile = doc.profiles.find((one) => one.id === profileId);
  if (
    profileId !== null &&
    (profile === undefined ||
      (requirements !== undefined && !isModelCompatible(profile, requirements)) ||
      resolvedModelProfile(doc, profileId) === undefined)
  ) {
    return null;
  }
  const bindings = { ...doc.bindings };
  if (profileId === null) {
    delete bindings[key];
  } else {
    bindings[key] = profileId;
  }
  return { ...doc, bindings };
}

export function boundModelProfile(
  doc: ModelProfileDoc,
  key: string,
): { readonly profile: ResolvedModelProfile; readonly apiKey: string } | undefined {
  const id = doc.bindings[key];
  return id === undefined ? undefined : resolvedModelProfile(doc, id);
}
