import { providerAvailability } from './model-provider-rpc.js';
/** 模型资料相关 RPC：读取候选、保存前探测、补全存量、资料库状态。 */
import {
  createEndpointTransport,
  isEndpointProtocol,
  upsertModelProfile,
  validateModelChannel,
  type ModelCatalogEntry,
  type ModelChannel,
  type ModelProfile,
  type ModelProfileDoc,
} from '@topos/core';
import { providerModelIds, type CatalogSnapshot } from '@topos/model-catalog';

import { localClientOf, localTransportOf } from './local-model-provider.js';
import { channelConnections } from './model-connection.js';
import { HostError } from './errors.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import { listModelsFor, mutateModelDoc, readModelDoc } from './model-doc.js';
import { applySuggestion, candidateOf, suggestionOf } from './model-facts.js';
import { modelKnowledgeOf } from './model-knowledge.js';
import {
  clearIncompatible,
  incompatibleReferenceError,
  incompatibleReferences,
  sameReferences,
} from './model-references.js';
import { pluginModelSlots } from './plugin-model-slots.js';
import type { ToposHost } from './host.js';

function invalid(message: string, cause?: unknown): HostError {
  return new HostError('INVALID_PARAMS', message, { rpcCode: -32602, cause });
}

interface ListingTarget {
  readonly protocol?: ModelChannel['protocol'] | undefined;
  readonly baseUrl: string;
  readonly auth: ModelChannel['auth'];
  readonly credentialHeader?: ModelChannel['credentialHeader'];
  readonly apiKey: string;
  readonly providerId?: string | undefined;
}

/**
 * 读取失败的原因，给界面拼进错误标题。
 *
 * 不透传服务端原文：那是英文，还带 `request_id` 一类用户用不上的东西；界面按这句话决定
 * 下一步说什么。排障用的原文留在 `cause` 上。
 */
function readFailureOf(error: unknown): string {
  const status = (error as { status?: unknown }).status;
  if (typeof status !== 'number') {
    return '无法连接到服务';
  }
  if (status === 401 || status === 403) {
    return '服务拒绝了 API 密钥';
  }
  if (status === 404 || status === 405 || status === 501) {
    return '服务未提供模型目录接口';
  }
  if (status === 429) {
    return '请求过于频繁';
  }
  return status >= 500 ? '服务暂时不可用' : '服务未返回可识别的模型列表';
}

async function listedEntries(
  target: ListingTarget,
  snapshot: CatalogSnapshot,
): Promise<{ readonly entries: readonly ModelCatalogEntry[]; readonly degraded?: string }> {
  const transport = createEndpointTransport({
    protocol: target.protocol,
    baseUrl: target.baseUrl,
    apiKey: target.apiKey,
    auth: target.auth,
    credentialHeader: target.credentialHeader,
    timeoutMs: 15_000,
  });
  try {
    return { entries: await transport.listModels!({ attempt: 1 }) };
  } catch (error: unknown) {
    const known = providerModelIds(snapshot, target);
    if (known.length === 0) {
      throw new HostError('MODEL_CATALOG_READ_FAILED', readFailureOf(error), { cause: error });
    }
    return { entries: known.map((id) => ({ id })), degraded: readFailureOf(error) };
  }
}

function endpointFactsOf(entry: ModelCatalogEntry) {
  return {
    displayName: entry.displayName,
    contextWindow: entry.contextWindow,
    maxOutputTokens: entry.maxOutputTokens,
    inputModalities: entry.inputModalities,
  };
}

async function candidates(
  host: ToposHost,
  doc: ModelProfileDoc,
  target: ListingTarget,
  configured: ReadonlyMap<string, number>,
) {
  const knowledge = modelKnowledgeOf(host);
  if (doc.catalogAutoUpdate !== false) {
    knowledge.refreshInBackground();
  }
  const snapshot = await knowledge.snapshot();
  const { entries, degraded } = await listedEntries(target, snapshot);
  const context = { ...target, snapshot, slots: pluginModelSlots(host) };
  return {
    entries: [...new Map(entries.map((entry) => [entry.id, entry])).values()]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((entry) => ({
        ...candidateOf(context, entry.id, endpointFactsOf(entry), configured.get(entry.id) ?? 0),
        ...(entry.ownedBy === undefined ? {} : { ownedBy: entry.ownedBy }),
      })),
    ...(degraded === undefined ? {} : { degraded }),
    catalogVersion: snapshot.version,
  };
}

async function localCandidates(
  host: ToposHost,
  doc: ModelProfileDoc,
  providerId: string | undefined,
  channelId?: string,
) {
  const client = localClientOf(providerId);
  const entries = await localTransportOf(host, client).listModels({ attempt: 1 });
  return {
    entries: [...new Map(entries.map((entry) => [entry.id, entry])).values()].map((entry) => ({
      ...entry,
      kind: 'chat',
      purpose: 'chat',
      outputModalities: ['text'],
      configuredCount: doc.profiles.filter(
        (profile) => profile.channelId === channelId && profile.remoteModelId === entry.id,
      ).length,
    })),
  };
}

export async function catalogFor(host: ToposHost, channelId: string) {
  const doc = await readModelDoc(host.process.docs);
  const channel = doc.channels.find((one) => one.id === channelId);
  if (channel === undefined) {
    throw new HostError('MODEL_CHANNEL_NOT_FOUND', '模型渠道不存在，无法同步目录。', {
      rpcCode: -32602,
    });
  }
  if (channel.protocol === 'local-client') {
    return localCandidates(host, doc, channel.providerId, channel.id);
  }
  const apiKey = doc.channelSecrets[channelId] ?? '';
  if (channel.auth === 'bearer' && apiKey === '') {
    throw new HostError(
      'MODEL_CHANNEL_AUTH_REQUIRED',
      '该渠道尚未配置 API Key，无法同步模型目录。请补充密钥，或改用手动添加。',
    );
  }
  const configured = new Map<string, number>();
  for (const profile of doc.profiles.filter((one) => one.channelId === channelId)) {
    configured.set(profile.remoteModelId, (configured.get(profile.remoteModelId) ?? 0) + 1);
  }
  return candidates(host, doc, { ...channel, apiKey }, configured);
}

export function probeTargetOf(params: Record<string, unknown>): ListingTarget {
  const auth = params.auth;
  if (auth !== 'bearer' && auth !== 'none') {
    throw invalid('auth 只能是 bearer 或 none。');
  }
  const baseUrl = requiredString(params, 'baseUrl').trim().replace(/\/+$/, '');
  const providerId = optionalString(params, 'providerId');
  const protocol = params.protocol ?? 'openai-compatible';
  if (!isEndpointProtocol(protocol)) {
    throw invalid('protocol 只能是 openai-compatible 或 anthropic-messages。');
  }
  const credentialHeader = credentialHeaderOf(params);
  try {
    validateModelChannel({
      id: 'probe',
      displayName: 'probe',
      protocol,
      baseUrl,
      auth,
      ...(credentialHeader === undefined ? {} : { credentialHeader }),
    });
  } catch (error: unknown) {
    throw invalid(error instanceof Error ? error.message : String(error), error);
  }
  const apiKey = optionalString(params, 'apiKey')?.trim() ?? '';
  if (auth === 'bearer' && apiKey === '') {
    throw new HostError(
      'MODEL_CHANNEL_AUTH_REQUIRED',
      '尚未填写 API 密钥，无法读取模型列表。请填写密钥后重试。',
    );
  }
  return {
    protocol,
    baseUrl,
    auth,
    apiKey,
    ...(credentialHeader === undefined ? {} : { credentialHeader }),
    ...(providerId === undefined ? {} : { providerId }),
  };
}

/** 请求参数里的凭证请求头；取值是否合法交给 `validateModelChannel` 判。 */
export function credentialHeaderOf(
  params: Record<string, unknown>,
): ModelChannel['credentialHeader'] {
  const value = optionalString(params, 'credentialHeader');
  return value as ModelChannel['credentialHeader'];
}

/** 用表单里的连接信息读取候选。**不写盘**：取消添加不该留下空渠道。 */
export async function probeCatalog(host: ToposHost, params: Record<string, unknown>) {
  const doc = await readModelDoc(host.process.docs);
  if (params.protocol === 'local-client') {
    return localCandidates(host, doc, optionalString(params, 'providerId'));
  }
  return candidates(host, doc, probeTargetOf(params), new Map());
}

function resolveTargetOf(doc: ModelProfileDoc, params: Record<string, unknown>) {
  const channelId = optionalString(params, 'channelId');
  const channel = doc.channels.find((one) => one.id === channelId);
  const baseUrl = channel?.baseUrl ?? optionalString(params, 'baseUrl');
  const providerId = channel?.providerId ?? optionalString(params, 'providerId');
  return {
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(providerId === undefined ? {} : { providerId }),
  };
}

/** 手动输入的模型 ID 查资料库。只读快照，不访问端点，也不触发资料更新。 */
export async function resolveCatalog(host: ToposHost, params: Record<string, unknown>) {
  const { ids } = params;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    throw invalid('ids 必须是字符串数组。');
  }
  const doc = await readModelDoc(host.process.docs);
  const snapshot = await modelKnowledgeOf(host).snapshot();
  const context = { ...resolveTargetOf(doc, params), snapshot, slots: pluginModelSlots(host) };
  return {
    entries: (ids as readonly string[]).map((id) => candidateOf(context, id, undefined, 0)),
    catalogVersion: snapshot.version,
  };
}

function locatorOf(doc: ModelProfileDoc, profile: ModelProfile) {
  const channel = doc.channels.find((one) => one.id === profile.channelId);
  return { providerId: channel?.providerId, baseUrl: channel?.baseUrl };
}

export async function knowledgeStatus(host: ToposHost) {
  const doc = await readModelDoc(host.process.docs);
  return modelKnowledgeOf(host).status(doc.catalogAutoUpdate !== false);
}

export async function listModelsWithKnowledge(host: ToposHost) {
  const slots = pluginModelSlots(host);
  const listed = await listModelsFor(host.process.docs, slots);
  const available = await providerAvailability(host);
  const doc = await readModelDoc(host.process.docs);
  const snapshot = await modelKnowledgeOf(host).snapshot();
  const connections = await channelConnections(host, doc);
  return {
    ...listed,
    channels: listed.channels.map((channel) => ({
      ...channel,
      ...(connections.has(channel.id) ? { connection: connections.get(channel.id) } : {}),
      providerAvailable:
        channel.provider === undefined ||
        available.has(`${channel.provider.ownerId}:${channel.provider.kind}`),
    })),
    knowledge: await knowledgeStatus(host),
    profiles: listed.profiles.map((profile) => {
      const channel = doc.channels.find((one) => one.id === profile.channelId);
      if (
        channel?.provider !== undefined &&
        (!available.has(`${channel.provider.ownerId}:${channel.provider.kind}`) ||
          (channel.provider.catalog !== undefined &&
            !channel.provider.catalog.some((one) => one.id === profile.remoteModelId)))
      ) {
        return { ...profile, available: false };
      }
      if (channel?.protocol === 'local-client') {
        return { ...profile, interactiveOnly: true };
      }
      const suggestion = suggestionOf(profile, locatorOf(doc, profile), snapshot, slots);
      return suggestion === undefined ? profile : { ...profile, suggestion };
    }),
  };
}

interface ApplyItem {
  readonly profileId: string;
  readonly fields: readonly string[];
  readonly dismissed: readonly string[];
}

function stringsOf(raw: unknown, label: string): readonly string[] {
  if (!Array.isArray(raw) || !raw.every((value) => typeof value === 'string')) {
    throw invalid(`${label}必须是字符串数组。`);
  }
  return raw as readonly string[];
}

function applyItemsOf(params: Record<string, unknown>): readonly ApplyItem[] {
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw invalid('items 必须是非空数组。');
  }
  return params.items.map((raw: unknown) => {
    const item = asRecord(raw, 'item');
    return {
      profileId: requiredString(item, 'profileId'),
      fields: stringsOf(item.fields, 'fields '),
      dismissed: item.dismissed === undefined ? [] : stringsOf(item.dismissed, 'dismissed '),
    };
  });
}

function nextProfiles(
  doc: ModelProfileDoc,
  items: readonly ApplyItem[],
  snapshot: CatalogSnapshot,
  slots: ReturnType<typeof pluginModelSlots>,
): readonly ModelProfile[] {
  return items.flatMap((item) => {
    const profile = doc.profiles.find((one) => one.id === item.profileId);
    if (profile === undefined) {
      return [];
    }
    /* 在临界区内重算：用户确认之后资料或档案变过的话，以最新文档为准。 */
    const suggestion = suggestionOf(profile, locatorOf(doc, profile), snapshot, slots);
    const next =
      suggestion === undefined
        ? undefined
        : applySuggestion(profile, suggestion, item.fields, item.dismissed);
    return next === undefined ? [] : [next];
  });
}

export async function applyKnowledge(host: ToposHost, params: Record<string, unknown>) {
  const items = applyItemsOf(params);
  const confirmed =
    params.confirmedIncompatibleReferences === undefined
      ? undefined
      : (params.confirmedIncompatibleReferences as readonly string[]);
  const snapshot = await modelKnowledgeOf(host).snapshot();
  const slots = pluginModelSlots(host);
  try {
    return await mutateModelDoc(host.process.docs, (doc) => {
      const updated = nextProfiles(doc, items, snapshot, slots);
      const references = updated.flatMap((one) => incompatibleReferences(doc, one, slots));
      if (
        references.length > 0 &&
        (confirmed === undefined || !sameReferences(references, confirmed))
      ) {
        throw incompatibleReferenceError(references);
      }
      const next = updated.reduce(
        (current, one) => upsertModelProfile(clearIncompatible(current, one, slots), one),
        doc,
      );
      return { doc: next, result: { applied: updated.length, clearedReferences: references } };
    });
  } catch (error: unknown) {
    if (error instanceof TypeError && !(error instanceof HostError)) {
      throw invalid(error.message, error);
    }
    throw error;
  }
}

export async function refreshKnowledge(host: ToposHost) {
  await modelKnowledgeOf(host).refresh();
  return knowledgeStatus(host);
}

export async function setKnowledgeAutoUpdate(host: ToposHost, params: Record<string, unknown>) {
  if (typeof params.enabled !== 'boolean') {
    throw invalid('enabled 必须是布尔值。');
  }
  const enabled = params.enabled;
  await mutateModelDoc(host.process.docs, (doc) => ({
    doc: { ...doc, catalogAutoUpdate: enabled },
    result: undefined,
  }));
  return knowledgeStatus(host);
}
