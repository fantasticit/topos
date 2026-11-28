import { randomUUID } from 'node:crypto';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { InferenceClient, inferenceEndpoint } from './client.js';
import { configOf } from './control.js';
export const PROVIDER_METHODS = [
  'provider.detect',
  'provider.listModels',
  'provider.pullModel',
  'provider.status',
  'provider.cancel',
  'provider.removeModel',
] as const;
interface Job {
  operationId: string;
  baseUrl: string;
  model: string;
  phase: 'pulling' | 'completed' | 'failed' | 'cancelled';
  progress: Record<string, unknown>;
  controller: AbortController;
}
const jobs = new WeakMap<object, Map<string, Job>>();
function jobsOf(context: PluginControlContext) {
  if (!context.runtime || !context.userId) {
    throw new Error('当前用户存储不可用。');
  }
  let users = jobs.get(context.runtime);
  if (!users) {
    users = new Map();
    jobs.set(context.runtime, users);
  }
  return { users, userId: context.userId };
}
function endpointOf(value: unknown) {
  if (typeof value !== 'string') {
    throw new Error('请填写本机服务地址。');
  }
  return inferenceEndpoint(value.replace(/\/+$/u, '').replace(/\/v1$/u, ''));
}
function publicJob(job: Job) {
  return {
    operationId: job.operationId,
    model: job.model,
    phase: job.phase,
    progress: { ...job.progress },
  };
}
async function installedModels(client: InferenceClient, signal?: AbortSignal) {
  const models = await client.models(signal);
  const result = [];
  for (const one of models) {
    if (typeof one.name !== 'string') {
      throw new Error('模型目录格式无效。');
    }
    const info = await client.describe(one.name, signal);
    const capabilities = Array.isArray(info.capabilities) ? info.capabilities : [];
    let purpose: 'chat' | 'embedding' | 'unclassified' = 'unclassified';
    if (capabilities.includes('completion')) {
      purpose = 'chat';
    } else if (capabilities.includes('embedding')) {
      purpose = 'embedding';
    }
    result.push({
      id: one.name,
      purpose,
      ...(typeof one.size === 'number' ? { size: one.size } : {}),
    });
  }
  return result;
}
async function handle(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
) {
  context.signal?.throwIfAborted();
  const baseUrl = endpointOf(params.baseUrl);
  const client = new InferenceClient(baseUrl);
  if (method === 'provider.detect') {
    const config = await configOf(context);
    const legacyBaseUrls = config.endpoint ? [config.endpoint] : [];
    try {
      await client.models(context.signal);
      return { connected: true, baseUrl, transportBaseUrl: `${baseUrl}/v1`, legacyBaseUrls };
    } catch {
      return { connected: false, baseUrl, transportBaseUrl: `${baseUrl}/v1`, legacyBaseUrls };
    }
  }
  if (method === 'provider.listModels') {
    return installedModels(client, context.signal);
  }
  const { users, userId } = jobsOf(context);
  if (method === 'provider.status' || method === 'provider.cancel') {
    const job = users.get(userId);
    if (method === 'provider.status' && params.operationId === undefined) {
      return job?.baseUrl === baseUrl ? publicJob(job) : null;
    }
    if (!job || job.operationId !== params.operationId || job.baseUrl !== baseUrl) {
      throw new Error('未找到此供应商的获取记录，请重新读取。');
    }
    if (method === 'provider.cancel' && job.phase === 'pulling') {
      job.controller.abort();
      job.phase = 'cancelled';
    }
    return publicJob(job);
  }
  if (typeof params.model !== 'string' || params.model.trim() === '') {
    throw new Error('请填写模型名称。');
  }
  if (method === 'provider.removeModel') {
    return client.remove(params.model, context.signal);
  }
  if (method !== 'provider.pullModel') {
    throw new Error('供应商操作不可用。');
  }
  if (users.get(userId)?.phase === 'pulling') {
    throw new Error('已有模型正在获取，请等待完成或取消。');
  }
  const job: Job = {
    operationId: randomUUID(),
    baseUrl,
    model: params.model,
    phase: 'pulling',
    progress: {},
    controller: new AbortController(),
  };
  users.set(userId, job);
  const abort = () => {
    job.controller.abort();
    job.phase = 'cancelled';
  };
  context.signal?.addEventListener('abort', abort, { once: true });
  void client
    .pull(
      job.model,
      (progress) => {
        job.progress = progress;
      },
      job.controller.signal,
    )
    .then(
      () => {
        if (!job.controller.signal.aborted) {
          job.phase = 'completed';
        }
      },
      () => {
        job.phase = job.controller.signal.aborted ? 'cancelled' : 'failed';
      },
    )
    .finally(() => context.signal?.removeEventListener('abort', abort));
  return publicJob(job);
}
export const providerControl = controlContribution(PROVIDER_METHODS, handle);
