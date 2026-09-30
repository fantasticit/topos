import { validateThinking } from '@topos/core/thinking';
import { randomUUID } from 'node:crypto';

import {
  MAIN_MODEL_REQUIREMENTS,
  clearModelChannelSecret,
  createOpenAITransport,
  currentModelProfile,
  isModelCompatible,
  removeModelChannel,
  removeModelProfileWithImpact,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
  type ModelChannel,
  type ModelDefaults,
  type ModelModality,
  type ModelProfile,
  type ModelProfileDoc,
  type ModelPurpose,
} from '@topos/core';

import { HostError } from './errors.js';
import { capabilityBlocksOf, type CapabilityBlock } from './host-capabilities.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import { listModelsFor, mutateModelDoc, readModelDoc, selectModelFor } from './model-doc.js';
import type { ToposHost } from './host.js';

export const MODEL_METHODS = [
  'model.list',
  'model.select',
  'model.channel.upsert',
  'model.channel.remove',
  'model.catalog.list',
  'model.profile.create-many',
  'model.profile.update',
  'model.profile.remove',
] as const;

const PURPOSES: readonly ModelPurpose[] = [
  'chat',
  'embedding',
  'rerank',
  'image-generation',
  'unclassified',
];
const MODALITIES: readonly ModelModality[] = ['text', 'image', 'audio', 'video'];

function invalid(message: string, cause?: unknown): HostError {
  return new HostError('INVALID_PARAMS', message, { rpcCode: -32602, cause });
}

function stringArrayOf(raw: unknown, label: string): readonly string[] {
  if (!Array.isArray(raw) || !raw.every((value) => typeof value === 'string')) {
    throw invalid(`${label}必须是字符串数组。`);
  }
  return raw;
}

function filteredStringArrayOf(raw: unknown, label: string): readonly string[] {
  if (!Array.isArray(raw)) {
    throw invalid(`${label}必须是数组。`);
  }
  return raw.filter((value): value is string => typeof value === 'string');
}

function modalitiesOf(raw: unknown, label: string): readonly ModelModality[] {
  const values = stringArrayOf(raw, label);
  if (values.some((value) => !MODALITIES.includes(value as ModelModality))) {
    throw invalid(`${label}包含不支持的模态。`);
  }
  return [...new Set(values)] as readonly ModelModality[];
}

function optionalNumber(raw: unknown, label: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'number') {
    throw invalid(`${label}必须是数字。`);
  }
  return raw;
}

function purposeOf(raw: unknown): ModelPurpose {
  if (typeof raw !== 'string' || !PURPOSES.includes(raw as ModelPurpose)) {
    throw invalid('purpose 不受支持。');
  }
  return raw as ModelPurpose;
}

function defaultsOf(raw: unknown, purpose: ModelPurpose): ModelDefaults {
  const defaults = raw === undefined ? {} : asRecord(raw, 'defaults');
  if (purpose === 'chat') {
    return {
      purpose,
      ...(optionalNumber(defaults.temperature, 'temperature') === undefined
        ? {}
        : { temperature: optionalNumber(defaults.temperature, 'temperature') }),
      ...(optionalNumber(defaults.topP, 'topP') === undefined
        ? {}
        : { topP: optionalNumber(defaults.topP, 'topP') }),
      ...(optionalNumber(defaults.maxOutputTokens, 'maxOutputTokens') === undefined
        ? {}
        : { maxOutputTokens: optionalNumber(defaults.maxOutputTokens, 'maxOutputTokens') }),
    };
  }
  if (purpose === 'embedding') {
    const dimensions = optionalNumber(defaults.dimensions, 'dimensions');
    return { purpose, ...(dimensions === undefined ? {} : { dimensions }) };
  }
  if (purpose === 'image-generation') {
    const defaultSize = optionalString(defaults, 'defaultSize');
    return { purpose, ...(defaultSize === undefined ? {} : { defaultSize }) };
  }
  return { purpose };
}

function profileFrom(raw: unknown, id: string): ModelProfile {
  const value = asRecord(raw, 'profile');
  const purpose = purposeOf(value.purpose);
  const fillUsage =
    value.fillUsage === undefined ? [] : filteredStringArrayOf(value.fillUsage, 'fillUsage');
  const contextWindow = optionalNumber(value.contextWindow, 'contextWindow');
  const rpmLimit = optionalNumber(value.rpmLimit, 'rpmLimit');
  return {
    id,
    channelId: requiredString(value, 'channelId'),
    displayName: requiredString(value, 'displayName'),
    remoteModelId: requiredString(value, 'remoteModelId'),
    purpose,
    inputModalities: modalitiesOf(value.inputModalities, 'inputModalities'),
    outputModalities: modalitiesOf(value.outputModalities, 'outputModalities'),
    defaults: defaultsOf(value.defaults, purpose),
    ...(value.thinking === undefined ? {} : { thinking: validateThinking(value.thinking) }),
    fillUsage,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(rpmLimit === undefined ? {} : { rpmLimit }),
    ...(value.usageScope === 'cache-included' || value.usageScope === 'cache-excluded'
      ? { usageScope: value.usageScope }
      : {}),
  };
}

function channelFrom(params: Record<string, unknown>, id: string): ModelChannel {
  if (params.protocol !== undefined && params.protocol !== 'openai-compatible') {
    throw invalid('protocol 当前只支持 openai-compatible。');
  }
  const providerId = optionalString(params, 'providerId');
  let auth: ModelChannel['auth'];
  if (params.auth === 'none' || params.auth === 'bearer') {
    auth = params.auth;
  } else {
    throw invalid('auth 只能是 bearer 或 none。');
  }
  return {
    id,
    displayName: requiredString(params, 'displayName'),
    ...(providerId === undefined ? {} : { providerId }),
    protocol: 'openai-compatible',
    baseUrl: requiredString(params, 'baseUrl').trim().replace(/\/+$/, ''),
    auth,
  };
}

function providerIdOf(channel: ModelChannel): string {
  return channel.providerId ?? 'custom';
}

async function upsertChannel(host: ToposHost, params: Record<string, unknown>) {
  const id = optionalString(params, 'id') ?? randomUUID();
  const apiKey = optionalString(params, 'apiKey');
  if (apiKey !== undefined && params.clearApiKey === true) {
    throw invalid('不能同时设置并清除 API Key。');
  }
  try {
    const channel = channelFrom(params, id);
    return await mutateModelDoc(host.process.docs, (doc) => {
      const previous = doc.channels.find((one) => one.id === id);
      const existingSecret = doc.channelSecrets[id];
      const credentialBoundaryChanged =
        previous !== undefined &&
        (providerIdOf(previous) !== providerIdOf(channel) ||
          previous.protocol !== channel.protocol ||
          previous.baseUrl !== channel.baseUrl ||
          previous.auth !== channel.auth);
      if (
        credentialBoundaryChanged &&
        existingSecret !== undefined &&
        existingSecret !== '' &&
        apiKey === undefined &&
        params.clearApiKey !== true
      ) {
        throw new HostError(
          'MODEL_CHANNEL_SECRET_CONFIRMATION_REQUIRED',
          '提供商、端点或认证方式已变更。请重新填写 API Key，或明确清除已保存的密钥后再保存。',
          { rpcCode: -32602 },
        );
      }
      let next = upsertModelChannel(doc, channel, apiKey);
      if (params.clearApiKey === true) {
        next = clearModelChannelSecret(next, id);
      }
      return { doc: next, result: { id } };
    });
  } catch (error: unknown) {
    if (error instanceof TypeError) {
      throw invalid(error.message, error);
    }
    throw error;
  }
}

async function removeChannel(host: ToposHost, channelId: string) {
  return mutateModelDoc(host.process.docs, (doc) => {
    if (!doc.channels.some((channel) => channel.id === channelId)) {
      throw new HostError('MODEL_CHANNEL_NOT_FOUND', '要删除的模型渠道不存在。', {
        rpcCode: -32602,
      });
    }
    const removed = removeModelChannel(doc, channelId);
    return { doc: removed.doc, result: removed.impact };
  });
}

async function catalog(host: ToposHost, channelId: string) {
  const doc = await readModelDoc(host.process.docs);
  const channel = doc.channels.find((one) => one.id === channelId);
  if (channel === undefined) {
    throw new HostError('MODEL_CHANNEL_NOT_FOUND', '模型渠道不存在，无法同步目录。', {
      rpcCode: -32602,
    });
  }
  const apiKey = doc.channelSecrets[channelId] ?? '';
  if (channel.auth === 'bearer' && apiKey === '') {
    throw new HostError(
      'MODEL_CHANNEL_AUTH_REQUIRED',
      '该渠道尚未配置 API Key，无法同步模型目录。请补充密钥，或改用手动添加。',
    );
  }
  const transport = createOpenAITransport({
    baseUrl: channel.baseUrl,
    apiKey,
    auth: channel.auth,
    timeoutMs: 15_000,
  });
  const entries = await transport.listModels!({ attempt: 1 });
  const configured = new Map<string, number>();
  for (const profile of doc.profiles.filter((one) => one.channelId === channelId)) {
    configured.set(profile.remoteModelId, (configured.get(profile.remoteModelId) ?? 0) + 1);
  }
  return [...new Map(entries.map((entry) => [entry.id, entry])).values()]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((entry) => ({ ...entry, configuredCount: configured.get(entry.id) ?? 0 }));
}

function batchOf(params: Record<string, unknown>): readonly unknown[] {
  if (!Array.isArray(params.profiles) || params.profiles.length === 0) {
    throw invalid('profiles 必须是非空数组。');
  }
  return params.profiles;
}

async function createMany(host: ToposHost, params: Record<string, unknown>) {
  const rawProfiles = batchOf(params);
  const ids = rawProfiles.map(() => randomUUID());
  try {
    return await mutateModelDoc(host.process.docs, (doc) => {
      let next = doc;
      rawProfiles.forEach((raw, index) => {
        next = upsertModelProfile(next, profileFrom(raw, ids[index]!));
      });
      const rawDefault = params.defaultProfileIndex;
      if (
        rawDefault !== undefined &&
        (!Number.isInteger(rawDefault) || (rawDefault as number) < 0)
      ) {
        throw invalid('defaultProfileIndex 必须是批次内的非负整数下标。');
      }
      if (currentModelProfile(next) === null && rawDefault === undefined) {
        throw invalid('尚无默认模型，请明确选择本批次中的一个兼容对话模型。');
      }
      if (rawDefault !== undefined) {
        const selectedId = ids[rawDefault as number];
        if (selectedId === undefined) {
          throw invalid('defaultProfileIndex 超出本批次范围。');
        }
        const selected = selectModelProfile(next, selectedId);
        if (selected === null) {
          throw invalid('指定的默认模型不可用。请检查渠道凭据、模型用途与输入输出模态。');
        }
        next = selected;
      }
      return { doc: next, result: { ids, currentId: next.currentId } };
    });
  } catch (error: unknown) {
    if (error instanceof TypeError && !(error instanceof HostError)) {
      throw invalid(error.message, error);
    }
    throw error;
  }
}

function incompatibleReferences(
  doc: ModelProfileDoc,
  profile: ModelProfile,
  blocks: readonly CapabilityBlock[],
): readonly string[] {
  const references: string[] = [];
  if (doc.currentId === profile.id && !isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)) {
    references.push('默认对话模型');
  }
  for (const block of blocks) {
    for (const slot of block.models ?? []) {
      if (doc.bindings[slot.key] === profile.id && !isModelCompatible(profile, slot.requirements)) {
        references.push(slot.label);
      }
    }
  }
  return references;
}

function sameReferences(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length && left.every((reference, index) => reference === right[index])
  );
}

function confirmedReferences(params: Record<string, unknown>): readonly string[] | undefined {
  return params.confirmedIncompatibleReferences === undefined
    ? undefined
    : stringArrayOf(params.confirmedIncompatibleReferences, 'confirmedIncompatibleReferences');
}

function incompatibleReferenceError(references: readonly string[]): HostError {
  return new HostError(
    'MODEL_REFERENCES_INCOMPATIBLE',
    `新的模型分类与以下引用不兼容：${references.join('、')}。请确认解除这些引用后再保存。`,
    { details: { references } },
  );
}

function clearIncompatible(
  doc: ModelProfileDoc,
  profile: ModelProfile,
  blocks: readonly CapabilityBlock[],
): ModelProfileDoc {
  const nextBindings = { ...doc.bindings };
  for (const block of blocks) {
    for (const slot of block.models ?? []) {
      if (nextBindings[slot.key] === profile.id && !isModelCompatible(profile, slot.requirements)) {
        delete nextBindings[slot.key];
      }
    }
  }
  return {
    ...doc,
    currentId:
      doc.currentId === profile.id && !isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)
        ? null
        : doc.currentId,
    bindings: nextBindings,
  };
}

async function updateProfile(host: ToposHost, params: Record<string, unknown>) {
  const id = requiredString(params, 'id');
  try {
    const profile = profileFrom(params, id);
    const confirmed = confirmedReferences(params);
    return await mutateModelDoc(host.process.docs, (doc) => {
      if (!doc.profiles.some((one) => one.id === id)) {
        throw new HostError('MODEL_NOT_FOUND', '要修改的模型配置不存在。', {
          rpcCode: -32602,
        });
      }
      const blocks = capabilityBlocksOf(host);
      const references = incompatibleReferences(doc, profile, blocks);
      if (
        references.length > 0 &&
        (confirmed === undefined || !sameReferences(references, confirmed))
      ) {
        throw incompatibleReferenceError(references);
      }
      const base = references.length === 0 ? doc : clearIncompatible(doc, profile, blocks);
      return {
        doc: upsertModelProfile(base, profile),
        result: { id, clearedReferences: references },
      };
    });
  } catch (error: unknown) {
    if (error instanceof TypeError && !(error instanceof HostError)) {
      throw invalid(error.message, error);
    }
    throw error;
  }
}

async function removeProfile(host: ToposHost, profileId: string) {
  return mutateModelDoc(host.process.docs, (doc) => {
    if (!doc.profiles.some((profile) => profile.id === profileId)) {
      throw new HostError('MODEL_NOT_FOUND', '要删除的模型配置不存在。', {
        rpcCode: -32602,
      });
    }
    const removed = removeModelProfileWithImpact(doc, profileId);
    return { doc: removed.doc, result: removed.impact };
  });
}

export async function handleModel(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'model.list') {
    return listModelsFor(host.process.docs, capabilityBlocksOf(host));
  }
  if (method === 'model.select') {
    return selectModelFor(host.process.docs, requiredString(params, 'profileId'));
  }
  if (method === 'model.channel.upsert') {
    return upsertChannel(host, params);
  }
  if (method === 'model.channel.remove') {
    return removeChannel(host, requiredString(params, 'channelId'));
  }
  if (method === 'model.catalog.list') {
    return catalog(host, requiredString(params, 'channelId'));
  }
  if (method === 'model.profile.create-many') {
    return createMany(host, params);
  }
  if (method === 'model.profile.update') {
    return updateProfile(host, params);
  }
  if (method === 'model.profile.remove') {
    return removeProfile(host, requiredString(params, 'profileId'));
  }
  throw new HostError('UNKNOWN_METHOD', `未知模型方法 ${method}。`, { rpcCode: -32601 });
}
