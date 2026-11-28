import { randomUUID } from 'node:crypto';
import { userDataDocKey } from '@topos/core';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { InferenceClient, inferenceEndpoint } from './client.js';
export const INFERENCE_METHODS = [
  'inference.read',
  'inference.configure',
  'inference.models',
  'inference.pull',
  'inference.status',
  'inference.cancel',
  'inference.remove',
] as const;
interface Config {
  revision: number;
  endpoint: string | null;
}
interface Job {
  operationId: string;
  model: string;
  phase: 'pulling' | 'completed' | 'failed' | 'cancelled';
  progress: Record<string, unknown>;
  controller: AbortController;
}
const owners = new WeakMap<object, Map<string, Map<string, Job>>>();
function scope(context: PluginControlContext) {
  if (!context.runtime || !context.userId) {
    throw new Error('当前运行入口未提供本机用户存储。');
  }
  context.signal?.throwIfAborted();
  return {
    runtime: context.runtime,
    userId: context.userId,
    key: userDataDocKey(context.userId, 'local-inference', 'config.json'),
  };
}
function jobsOf(context: PluginControlContext): Map<string, Job> {
  const { runtime, userId } = scope(context);
  let users = owners.get(runtime);
  if (!users) {
    users = new Map();
    owners.set(runtime, users);
  }
  let jobs = users.get(userId);
  if (!jobs) {
    jobs = new Map();
    users.set(userId, jobs);
  }
  return jobs;
}
export async function configOf(context: PluginControlContext): Promise<Config> {
  const { runtime, key } = scope(context);
  const raw = await runtime.docs.read(key);
  if (raw === null) {
    return { revision: 0, endpoint: null };
  }
  const value = JSON.parse(raw) as Config;
  if (
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    (value.endpoint !== null && inferenceEndpoint(value.endpoint) !== value.endpoint)
  ) {
    throw new Error('本机推理配置无效，请保留配置并重新设置。');
  }
  return value;
}
function nameOf(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 256) {
    throw new Error('操作参数无效。');
  }
  return value;
}
/** 设置重新打开后只恢复当前用户的活动操作，不列出其他用户的任务。 */
function activePullOf(context: PluginControlContext) {
  const active = [...jobsOf(context).values()].find((job) => job.phase === 'pulling');
  return active
    ? {
        operationId: active.operationId,
        model: active.model,
        phase: active.phase,
        progress: { ...active.progress },
      }
    : null;
}
async function handle(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
) {
  const { runtime, key } = scope(context);
  if (method === 'inference.configure') {
    const endpoint = inferenceEndpoint(nameOf(params.endpoint));
    if (!runtime.docs.runExclusive) {
      throw new Error('当前存储不支持原子保存。');
    }
    return runtime.docs.runExclusive(key, async () => {
      const current = await configOf(context);
      if (
        params.revision !== current.revision ||
        [...jobsOf(context).values()].some((job) => job.phase === 'pulling')
      ) {
        throw new Error('配置已变化或仍在拉取模型，请读取当前状态后重试。');
      }
      context.signal?.throwIfAborted();
      const next = { revision: current.revision + 1, endpoint };
      await runtime.docs.write(key, JSON.stringify(next));
      return next;
    });
  }
  const config = await configOf(context);
  if (method === 'inference.read') {
    return {
      activePull: activePullOf(context),
      ...config,
      availability: config.endpoint ? 'configured' : 'not-connected',
      engine: 'Ollama',
      probe: 'not-tested',
    };
  }
  if (method === 'inference.status' || method === 'inference.cancel') {
    const job = jobsOf(context).get(nameOf(params.operationId));
    if (!job) {
      throw new Error('未找到本次拉取记录；重启后可重新拉取以复用服务端已有文件。');
    }
    if (method === 'inference.cancel' && job.phase === 'pulling') {
      job.controller.abort();
    }
    return {
      operationId: job.operationId,
      model: job.model,
      phase: job.phase,
      progress: job.progress,
    };
  }
  if (!config.endpoint) {
    throw new Error('尚未连接本机推理服务，请先配置地址。');
  }
  const client = new InferenceClient(config.endpoint);
  if (method === 'inference.models') {
    return client.models(context.signal);
  }
  const model = nameOf(params.model);
  if (method === 'inference.remove') {
    if (params.confirm !== true) {
      throw new Error('删除前需要确认模型与作用域。');
    }
    return client.remove(model, context.signal);
  }
  if (method !== 'inference.pull' || params.confirm !== true) {
    throw new Error('请确认模型来源后再拉取。');
  }
  const jobs = jobsOf(context);
  for (const [id, job] of jobs) {
    if (job.phase !== 'pulling') {
      jobs.delete(id);
    }
  }
  if ([...jobs.values()].some((job) => job.phase === 'pulling')) {
    throw new Error('已有模型正在拉取，请等待或取消。');
  }
  const controller = new AbortController();
  const job: Job = { operationId: randomUUID(), model, phase: 'pulling', progress: {}, controller };
  jobs.set(job.operationId, job);
  const abort = () => controller.abort();
  context.signal?.addEventListener('abort', abort, { once: true });
  void client
    .pull(
      model,
      (progress) => {
        job.progress = progress;
      },
      controller.signal,
    )
    .then(
      () => {
        job.phase = 'completed';
      },
      () => {
        job.phase = controller.signal.aborted ? 'cancelled' : 'failed';
      },
    )
    .finally(() => context.signal?.removeEventListener('abort', abort));
  return { operationId: job.operationId, phase: job.phase };
}
export const inferenceControl = controlContribution(INFERENCE_METHODS, handle);
