/**
 * 把资料库的解析结果翻译成宿主的词汇：用途、候选、建议。全部是纯函数。
 *
 * **平台不认识任何插件用途名。** 生成类模型的用途到插件模型槽的 `requirements` 里按输出
 * 模态找；找不到就用类型本身当开放用途键，并如实报告「当前没有功能使用」。
 */
import {
  matchProvider,
  resolveModelFacts,
  suggestThinking,
  type CatalogSnapshot,
  type EndpointFacts,
  type ModelFacts,
  type ModelKind,
  type ProviderLocator,
} from '@topos/model-catalog';
import { validateThinking, type ThinkingConfig } from '@topos/core/thinking';

import type {
  ModelBindingSlot,
  ModelFactSource,
  ModelKnowledge,
  ModelModality,
  ModelProfile,
} from '@topos/core';

const CORE_KINDS: readonly ModelKind[] = ['chat', 'embedding', 'rerank'];

const KIND_OUTPUT: Partial<Record<ModelKind, ModelModality>> = {
  image: 'image',
  video: 'video',
  speech: 'audio',
  transcription: 'text',
};

const KIND_INPUT: Partial<Record<ModelKind, ModelModality>> = { transcription: 'audio' };

export interface PurposeResolution {
  readonly purpose?: string;
  readonly hasConsumer: boolean;
}

function slotPurposeOf(
  modality: ModelModality | undefined,
  slots: readonly ModelBindingSlot[],
  inputModality?: ModelModality,
): string | undefined {
  if (modality === undefined) {
    return undefined;
  }
  return slots
    .flatMap((slot) => slot.requirements.anyOf)
    .find(
      (requirement) =>
        requirement.purpose !== 'chat' &&
        requirement.outputModalities?.includes(modality) &&
        (inputModality === undefined || requirement.inputModalities?.includes(inputModality)),
    )?.purpose;
}

export function purposeOfKind(
  kind: ModelKind,
  slots: readonly ModelBindingSlot[],
): PurposeResolution {
  if (kind === 'unknown') {
    return { hasConsumer: true };
  }
  if (CORE_KINDS.includes(kind)) {
    return { purpose: kind, hasConsumer: true };
  }
  const purpose = slotPurposeOf(KIND_OUTPUT[kind], slots, KIND_INPUT[kind]);
  return purpose === undefined
    ? { purpose: kind, hasConsumer: false }
    : { purpose, hasConsumer: true };
}

/**
 * 资料库里的一个远端模型若按资料直接用，会是什么用途与模态（只用于挑选，不写回档案）。
 * 模态缺记录时按类型推：类型只认得出用途时，输入输出取该类型的典型模态。
 */
export function catalogShapeOf(
  facts: ModelFacts,
  slots: readonly ModelBindingSlot[],
): Pick<ModelProfile, 'inputModalities' | 'outputModalities'> & { readonly purpose?: string } {
  const { purpose } = purposeOfKind(facts.kind, slots);
  const input = KIND_INPUT[facts.kind];
  const output = KIND_OUTPUT[facts.kind];
  return {
    ...(purpose === undefined ? {} : { purpose }),
    inputModalities: facts.inputModalities ?? [input ?? 'text'],
    outputModalities: facts.outputModalities ?? [output ?? 'text'],
  };
}

function validThinkingOf(facts: ModelFacts, providerId: string | undefined) {
  const suggested = suggestThinking(facts, providerId);
  return suggested === undefined ? undefined : validateThinking(suggested);
}

export interface CatalogTarget extends ProviderLocator {
  readonly slots: readonly ModelBindingSlot[];
  readonly snapshot: CatalogSnapshot;
}

export function candidateOf(
  target: CatalogTarget,
  id: string,
  endpoint: EndpointFacts | undefined,
  configuredCount: number,
) {
  const facts = resolveModelFacts(target.snapshot, {
    remoteId: id,
    providerId: target.providerId,
    baseUrl: target.baseUrl,
    endpoint,
  });
  const thinking = validThinkingOf(facts, matchProvider(target.snapshot, target));
  return {
    ...facts,
    id,
    ...purposeOfKind(facts.kind, target.slots),
    ...(thinking === undefined ? {} : { suggestedThinking: thinking }),
    configuredCount,
  };
}

const DISPLAY_FIELDS = [
  'displayName',
  'maxOutputTokens',
  'dimensions',
  'toolCalls',
  'thinking',
  'releaseDate',
] as const;

function isManual(profile: ModelProfile, field: string): boolean {
  return profile.knowledge?.sources[field] === 'manual';
}

/** 展示资料的新快照。用户手动改过的字段保留旧值与 `manual` 来源。 */
function knowledgeOf(profile: ModelProfile, facts: ModelFacts, version: string): ModelKnowledge {
  const merged: Record<string, unknown> = {};
  const sources: Record<string, ModelFactSource> = { ...profile.knowledge?.sources };
  for (const field of DISPLAY_FIELDS) {
    const manual = isManual(profile, field);
    const value = manual ? profile.knowledge?.[field] : facts[field];
    if (value !== undefined) {
      merged[field] = value;
    }
    const source = facts.sources[field];
    if (!manual && source !== undefined) {
      sources[field] = source;
    }
  }
  return { ...(merged as Partial<ModelKnowledge>), sources, catalogVersion: version };
}

function sameKnowledge(left: ModelKnowledge | undefined, right: ModelKnowledge): boolean {
  const comparable = (value: ModelKnowledge | undefined) =>
    JSON.stringify([
      ...DISPLAY_FIELDS.map((field) => value?.[field] ?? null),
      value?.sources ?? {},
    ]);
  return comparable(left) === comparable(right);
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

export interface ModelSuggestion {
  readonly purpose?: string;
  readonly inputModalities?: readonly ModelModality[];
  readonly outputModalities?: readonly ModelModality[];
  readonly contextWindow?: number;
  readonly thinking?: ThinkingConfig;
  readonly knowledge: ModelKnowledge;
  readonly sources: Readonly<Record<string, ModelFactSource>>;
}

function isSettable(profile: ModelProfile, field: string, source: ModelFactSource | undefined) {
  return source !== undefined && !isManual(profile, field);
}

function runtimeSuggestion(
  profile: ModelProfile,
  facts: ModelFacts,
  purpose: string | undefined,
  thinking: ThinkingConfig | undefined,
): Partial<Omit<ModelSuggestion, 'knowledge' | 'sources'>> {
  const { sources } = facts;
  /*
   * 只纠正落进缺省的用途。其他用途是用户或插件明确选的：提供它的插件此刻停用时，
   * 这里算出的是通用类型，写回去就把一个正确的用途改坏了。
   */
  const correctable = profile.purpose === 'chat' || profile.purpose === 'unclassified';
  const nextPurpose =
    correctable &&
    purpose !== undefined &&
    purpose !== profile.purpose &&
    isSettable(profile, 'purpose', sources.kind)
      ? purpose
      : undefined;
  const contextWindow =
    /* 没有来源记录却有值的是升级前用户手填的，同样不动。 */
    profile.contextWindow === undefined &&
    isSettable(profile, 'contextWindow', sources.contextWindow)
      ? facts.contextWindow
      : undefined;
  const modalities = (field: 'inputModalities' | 'outputModalities') => {
    const value = facts[field];
    return value !== undefined &&
      isSettable(profile, field, sources[field]) &&
      !sameSet(value, profile[field])
      ? { [field]: value }
      : {};
  };
  const wantsThinking =
    (nextPurpose ?? profile.purpose) === 'chat' &&
    profile.thinking === undefined &&
    !isManual(profile, 'thinking');
  return {
    ...(nextPurpose === undefined ? {} : { purpose: nextPurpose }),
    ...modalities('inputModalities'),
    ...modalities('outputModalities'),
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(wantsThinking && thinking !== undefined ? { thinking } : {}),
  };
}

function suggestionSources(
  fields: object,
  sources: Readonly<Record<string, ModelFactSource>>,
): Readonly<Record<string, ModelFactSource>> {
  return Object.fromEntries(
    Object.keys(fields).flatMap((field) => {
      const source = sources[field === 'purpose' ? 'kind' : field];
      return source === undefined ? [] : [[field, source]];
    }),
  );
}

/** 资料库与档案的差异。没有差异时返回 `undefined`。手动字段永远不进建议。 */
export function suggestionOf(
  profile: ModelProfile,
  locator: ProviderLocator,
  snapshot: CatalogSnapshot,
  slots: readonly ModelBindingSlot[],
): ModelSuggestion | undefined {
  const facts = resolveModelFacts(snapshot, { ...locator, remoteId: profile.remoteModelId });
  const { purpose } = purposeOfKind(facts.kind, slots);
  const thinking = validThinkingOf(facts, matchProvider(snapshot, locator));
  const runtime = runtimeSuggestion(profile, facts, purpose, thinking);
  const knowledge = knowledgeOf(profile, facts, snapshot.version);
  if (Object.keys(runtime).length === 0 && sameKnowledge(profile.knowledge, knowledge)) {
    return undefined;
  }
  return { ...runtime, knowledge, sources: suggestionSources(runtime, facts.sources) };
}

const RUNTIME_FIELDS = [
  'purpose',
  'inputModalities',
  'outputModalities',
  'contextWindow',
  'thinking',
] as const;

function withPurposeChange(profile: ModelProfile, purpose: string): ModelProfile {
  if (purpose === profile.purpose) {
    return profile;
  }
  const { thinking, ...rest } = profile;
  return {
    ...rest,
    purpose,
    defaults: { purpose },
    ...(purpose === 'chat' && thinking !== undefined ? { thinking } : {}),
  };
}

/** 把选中的建议字段写进档案。没有任何字段落地时返回 `undefined`。 */
export function applySuggestion(
  profile: ModelProfile,
  suggestion: ModelSuggestion,
  fields: readonly string[],
  dismissed: readonly string[] = [],
): ModelProfile | undefined {
  const picked = RUNTIME_FIELDS.filter(
    (field) => fields.includes(field) && suggestion[field] !== undefined,
  );
  const takesKnowledge = fields.includes('knowledge');
  if (picked.length === 0 && !takesKnowledge) {
    return undefined;
  }
  const base = withPurposeChange(profile, suggestion.purpose ?? profile.purpose);
  const start = picked.includes('purpose') ? base : profile;
  const values = Object.fromEntries(picked.map((field) => [field, suggestion[field]]));
  const pickedSources = Object.fromEntries(
    picked.flatMap((field) => {
      const source = suggestion.sources[field];
      return source === undefined ? [] : [[field, source]];
    }),
  );
  const display = takesKnowledge ? suggestion.knowledge : profile.knowledge;
  /* 写入的字段不再算忽略：用户改了主意时，下一次资料变化仍要提醒。 */
  const ignored = [...new Set([...(profile.knowledge?.dismissed ?? []), ...dismissed])].filter(
    (field) => !fields.includes(field),
  );
  return {
    ...start,
    ...values,
    knowledge: {
      ...display,
      sources: { ...display?.sources, ...pickedSources },
      ...(ignored.length === 0 ? {} : { dismissed: ignored }),
    },
  };
}

const USER_EDITABLE_FIELDS = RUNTIME_FIELDS;

/** 用户在详情里改过的字段，来源记为 `manual`，此后资料库不再动它们。 */
export function withManualSources(previous: ModelProfile, next: ModelProfile): ModelProfile {
  const changed = USER_EDITABLE_FIELDS.filter(
    (field) => JSON.stringify(previous[field]) !== JSON.stringify(next[field]),
  );
  if (changed.length === 0) {
    return next;
  }
  const manual = Object.fromEntries(changed.map((field) => [field, 'manual' as const]));
  const knowledge = next.knowledge ?? previous.knowledge;
  return { ...next, knowledge: { ...knowledge, sources: { ...knowledge?.sources, ...manual } } };
}
