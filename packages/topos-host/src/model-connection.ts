/**
 * 来源连接状态的唯一事实源：宿主对来源做一次最小生成探测，把结果按用户持久化。
 *
 * 探测本身（输出上限 1 的真实生成与失败归类）在 `@topos/core` 的 `probeEndpointGeneration`。
 *
 * 每条记录带一份来源指纹（协议、地址、认证方式、凭据的摘要）。来源被改过之后指纹对不上，
 * 那条记录就当没有：旧密钥测出来的「已连接」不该挂在新密钥上。指纹只留在宿主，不交给界面。
 */
import { probeEndpointGeneration, userDocKey } from '@topos/core';
import type { DocStore, ModelChannel, ModelProfileDoc } from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';
import { probeTargetOf } from './model-catalog-rpc.js';
import { readModelDoc } from './model-doc.js';
import { digest, exclusive } from './model-management-values.js';

const FILE = 'model-connection-status.json';
const PROBE_TIMEOUT_MS = 15_000;

export interface ChannelConnection {
  readonly status: 'connected' | 'failed';
  readonly checkedAt: string;
  readonly category?: string;
  readonly code?: string;
}

interface StoredConnection extends ChannelConnection {
  readonly fingerprint: string;
}

type Stored = Readonly<Record<string, StoredConnection>>;

function fingerprintOf(channel: ModelChannel, secret: string): string {
  return digest([
    channel.protocol,
    channel.baseUrl,
    channel.auth,
    // 缺省的放法不进指纹，旧记录照旧有效；换了放法就该重测。
    ...(channel.credentialHeader === undefined ? [] : [channel.credentialHeader]),
    digest(secret),
  ]);
}

function isStoredConnection(value: unknown): value is StoredConnection {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const one = value as Record<string, unknown>;
  return (
    (one.status === 'connected' || one.status === 'failed') &&
    typeof one.checkedAt === 'string' &&
    typeof one.fingerprint === 'string'
  );
}

/** 文件缺失或损坏都按「从未探测」处理：状态记录不是必须保住的数据。 */
async function readStored(docs: DocStore, userId: string): Promise<Stored> {
  const raw = await docs.read(userDocKey(userId, FILE));
  if (raw === null) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(([, value]) =>
        isStoredConnection(value),
      ),
    ) as Stored;
  } catch {
    return {};
  }
}

function publicOf(stored: StoredConnection): ChannelConnection {
  return {
    status: stored.status,
    checkedAt: stored.checkedAt,
    ...(stored.category === undefined ? {} : { category: stored.category }),
    ...(stored.code === undefined ? {} : { code: stored.code }),
  };
}

/** 每个来源当前有效的连接状态；来源改过或从未探测的不出现。 */
export async function channelConnections(
  host: ToposHost,
  doc: ModelProfileDoc,
): Promise<ReadonlyMap<string, ChannelConnection>> {
  const stored = await readStored(host.process.docs, host.userId);
  const result = new Map<string, ChannelConnection>();
  for (const channel of doc.channels) {
    const one = stored[channel.id];
    if (
      one !== undefined &&
      one.fingerprint === fingerprintOf(channel, doc.channelSecrets[channel.id] ?? '')
    ) {
      result.set(channel.id, publicOf(one));
    }
  }
  return result;
}

type ProbeTarget = Pick<ModelChannel, 'protocol' | 'baseUrl' | 'auth' | 'credentialHeader'>;

async function probe(
  target: ProbeTarget,
  apiKey: string,
  model: string | undefined,
): Promise<Omit<ChannelConnection, 'checkedAt'>> {
  const result = await probeEndpointGeneration(
    {
      protocol: target.protocol,
      baseUrl: target.baseUrl,
      apiKey,
      auth: target.auth,
      credentialHeader: target.credentialHeader,
      timeoutMs: PROBE_TIMEOUT_MS,
    },
    model,
  );
  return {
    status: result.reached ? 'connected' : 'failed',
    ...(result.category === undefined ? {} : { category: result.category }),
    ...(result.code === undefined ? {} : { code: result.code }),
  };
}

function invalid(message: string): HostError {
  return new HostError('INVALID_PARAMS', message, { rpcCode: -32602 });
}

/**
 * 添加来源之前，用表单里的连接信息做同一种最小生成探测。**不写盘**：
 * 探测失败时界面要拦下保存，取消添加也不该留下任何记录。
 */
export async function probeDraftChannel(
  params: Record<string, unknown>,
): Promise<Omit<ChannelConnection, 'checkedAt'>> {
  const target = probeTargetOf(params);
  return probe(
    { ...target, protocol: target.protocol ?? 'openai-compatible' },
    target.apiKey,
    optionalString(params, 'remoteModelId'),
  );
}

/**
 * 对一个已保存的 API 来源做一次最小生成探测，并把结果记为它的连接状态。
 * 模型缺省取该来源下第一个模型档案；探测本身的失败不抛出，而是作为结果返回。
 */
export async function verifyChannel(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<ChannelConnection> {
  const channelId = requiredString(params, 'channelId');
  const doc = await readModelDoc(host.process.docs);
  const channel = doc.channels.find((one) => one.id === channelId);
  if (channel === undefined) {
    throw new HostError('MODEL_CHANNEL_NOT_FOUND', '模型渠道不存在。', { rpcCode: -32602 });
  }
  if (channel.protocol === 'local-client') {
    throw invalid('本机客户端渠道不走端点探测。');
  }
  const model =
    optionalString(params, 'remoteModelId') ??
    doc.profiles.find((one) => one.channelId === channelId)?.remoteModelId;
  if (model === undefined) {
    throw invalid('该渠道还没有模型，无法探测。');
  }
  const secret = doc.channelSecrets[channelId] ?? '';
  const connection: ChannelConnection = {
    ...(await probe(channel, secret, model)),
    checkedAt: new Date().toISOString(),
  };
  const key = userDocKey(host.userId, FILE);
  await exclusive(host.process.docs, key, async () => {
    const stored = await readStored(host.process.docs, host.userId);
    const next = {
      ...stored,
      [channelId]: { ...connection, fingerprint: fingerprintOf(channel, secret) },
    };
    await host.process.docs.write(key, JSON.stringify(next));
  });
  return connection;
}
