import { MODEL_PROVIDER_METHODS, handleModelProvider } from './model-provider-rpc.js';
import { validateThinking } from '@topos/core/thinking';
import { randomUUID } from 'node:crypto';

import {
  clearModelChannelSecret,
  currentModelProfile,
  isEndpointProtocol,
  removeModelChannel,
  removeModelProfileWithImpact,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
  type ModelChannel,
  type ModelDefaults,
  type ModelKnowledge,
  type ModelModality,
  type ModelProfile,
  type ModelPurpose,
} from '@topos/core';

import { localClientOf, localModelProviders } from './local-model-provider.js';
import { detectEndpoint } from './endpoint-detect.js';
import { probeDraftChannel, verifyChannel } from './model-connection.js';
import { HostError } from './errors.js';
import { pluginModelSlots } from './plugin-model-slots.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import {
  applyKnowledge,
  catalogFor,
  credentialHeaderOf,
  knowledgeStatus,
  resolveCatalog,
  listModelsWithKnowledge,
  probeCatalog,
  refreshKnowledge,
  setKnowledgeAutoUpdate,
} from './model-catalog-rpc.js';
import { mutateModelDoc, selectModelFor } from './model-doc.js';
import { withManualSources } from './model-facts.js';
import {
  clearIncompatible,
  incompatibleReferenceError,
  incompatibleReferences,
  sameReferences,
} from './model-references.js';
import type { ToposHost } from './host.js';
import { handleModelManagement, MODEL_MANAGEMENT_METHODS } from './model-management-rpc.js';

export const MODEL_METHODS = [
  ...MODEL_MANAGEMENT_METHODS,
  ...MODEL_PROVIDER_METHODS,
  'model.list',
  'model.select',
  'model.channel.upsert',
  'model.channel.remove',
  'model.channel.verify',
  'model.channel.probe',
  'model.endpoint.detect',
  'model.catalog.list',
  'model.catalog.probe',
  'model.catalog.local-providers',
  'model.profile.create-many',
  'model.profile.update',
  'model.profile.remove',
  'model.catalog.resolve',
  'model.profile.apply-knowledge',
  'model.knowledge.status',
  'model.knowledge.refresh',
  'model.knowledge.set-auto-update',
] as const;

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
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw invalid('purpose 不受支持。');
  }
  return raw;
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
  return { ...defaults, purpose };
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
    ...(value.knowledge === undefined ? {} : { knowledge: value.knowledge as ModelKnowledge }),
    fillUsage,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(rpmLimit === undefined ? {} : { rpmLimit }),
    ...(value.usageScope === 'cache-included' || value.usageScope === 'cache-excluded'
      ? { usageScope: value.usageScope }
      : {}),
  };
}

function channelFrom(params: Record<string, unknown>, id: string): ModelChannel {
  if (params.protocol === 'local-client') {
    const providerId = localClientOf(optionalString(params, 'providerId'));
    if (params.apiKey !== undefined || params.baseUrl !== '' || params.auth !== 'none') {
      throw invalid('本机客户端渠道不接受服务地址或密钥。');
    }
    return {
      id,
      displayName: requiredString(params, 'displayName'),
      providerId,
      protocol: 'local-client',
      baseUrl: '',
      auth: 'none',
    };
  }
  const protocol = params.protocol ?? 'openai-compatible';
  if (!isEndpointProtocol(protocol)) {
    throw invalid('protocol 只能是 openai-compatible、anthropic-messages 或 local-client。');
  }
  const providerId = optionalString(params, 'providerId');
  let auth: ModelChannel['auth'];
  if (params.auth === 'none' || params.auth === 'bearer') {
    auth = params.auth;
  } else {
    throw invalid('auth 只能是 bearer 或 none。');
  }
  const credentialHeader = credentialHeaderOf(params);
  return {
    id,
    displayName: requiredString(params, 'displayName'),
    ...(providerId === undefined ? {} : { providerId }),
    protocol,
    baseUrl: requiredString(params, 'baseUrl').trim().replace(/\/+$/, ''),
    auth,
    ...(credentialHeader === undefined ? {} : { credentialHeader }),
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
      if (previous !== undefined && previous.protocol !== channel.protocol) {
        throw invalid('请新建渠道来更换连接方式。');
      }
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

function batchOf(params: Record<string, unknown>): readonly unknown[] {
  if (!Array.isArray(params.profiles) || params.profiles.length === 0) {
    throw invalid('profiles 必须是非空数组。');
  }
  return params.profiles;
}

async function createMany(host: ToposHost, params: Record<string, unknown>) {
  const rawProfiles = batchOf(params);
  const ids = rawProfiles.map(() => randomUUID());
  const local =
    params.localChannel === undefined
      ? undefined
      : channelFrom(asRecord(params.localChannel, 'localChannel'), randomUUID());
  if (local !== undefined && local.protocol !== 'local-client') {
    throw invalid('此处只能新建本机客户端渠道。');
  }
  try {
    return await mutateModelDoc(host.process.docs, (doc) => {
      let next = local === undefined ? doc : upsertModelChannel(doc, local, undefined);
      rawProfiles.forEach((raw, index) => {
        const record = asRecord(raw, 'profile');
        next = upsertModelProfile(
          next,
          profileFrom(
            local === undefined ? record : { ...record, channelId: local.id },
            ids[index]!,
          ),
        );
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

function confirmedReferences(params: Record<string, unknown>): readonly string[] | undefined {
  return params.confirmedIncompatibleReferences === undefined
    ? undefined
    : stringArrayOf(params.confirmedIncompatibleReferences, 'confirmedIncompatibleReferences');
}

async function updateProfile(host: ToposHost, params: Record<string, unknown>) {
  const id = requiredString(params, 'id');
  try {
    const profile = profileFrom(params, id);
    const confirmed = confirmedReferences(params);
    return await mutateModelDoc(host.process.docs, (doc) => {
      const previous = doc.profiles.find((one) => one.id === id);
      if (previous === undefined) {
        throw new HostError('MODEL_NOT_FOUND', '要修改的模型配置不存在。', {
          rpcCode: -32602,
        });
      }
      const slots = pluginModelSlots(host);
      const references = incompatibleReferences(doc, profile, slots);
      if (
        references.length > 0 &&
        (confirmed === undefined || !sameReferences(references, confirmed))
      ) {
        throw incompatibleReferenceError(references);
      }
      const base = references.length === 0 ? doc : clearIncompatible(doc, profile, slots);
      return {
        doc: upsertModelProfile(base, withManualSources(previous, profile)),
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

/** 只看表单里的连接信息、不读写模型配置的方法（添加向导保存前用）。 */
const DRAFT_METHODS: Readonly<
  Record<string, ((params: Record<string, unknown>) => Promise<unknown>) | undefined>
> = {
  'model.channel.probe': probeDraftChannel,
  'model.endpoint.detect': (params) => detectEndpoint(params),
};

export async function handleModel(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if ((MODEL_PROVIDER_METHODS as readonly string[]).includes(method)) {
    return handleModelProvider(host, method, params);
  }
  if ((MODEL_MANAGEMENT_METHODS as readonly string[]).includes(method)) {
    return handleModelManagement(host, method, params);
  }
  const draftOnly = DRAFT_METHODS[method];
  if (draftOnly !== undefined) {
    return draftOnly(params);
  }
  if (method === 'model.list') {
    return listModelsWithKnowledge(host);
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
  if (method === 'model.channel.verify') {
    return verifyChannel(host, params);
  }
  if (method === 'model.catalog.list') {
    return catalogFor(host, requiredString(params, 'channelId'));
  }
  if (method === 'model.catalog.local-providers') {
    return localModelProviders(host);
  }
  if (method === 'model.catalog.probe') {
    return probeCatalog(host, params);
  }
  if (method === 'model.catalog.resolve') {
    return resolveCatalog(host, params);
  }
  if (method === 'model.profile.apply-knowledge') {
    return applyKnowledge(host, params);
  }
  if (method === 'model.knowledge.status') {
    return knowledgeStatus(host);
  }
  if (method === 'model.knowledge.refresh') {
    return refreshKnowledge(host);
  }
  if (method === 'model.knowledge.set-auto-update') {
    return setKnowledgeAutoUpdate(host, params);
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
