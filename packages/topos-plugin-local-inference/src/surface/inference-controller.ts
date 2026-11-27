import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
export type InferencePort = Pick<PluginSurfaceClient, 'callControl'>;
export interface LocalModel {
  name: string;
  size?: number;
}
export interface PullJob {
  operationId: string;
  phase: 'pulling' | 'completed' | 'failed' | 'cancelled';
  progress?: { completed?: number; total?: number };
}
interface InferenceState {
  config?: { revision: number; endpoint: string | null };
  models?: LocalModel[] | undefined;
  job?: PullJob | undefined;
  pending: boolean;
  error: string;
}
/** 界面只持有当前服务的查询结果，配置保存不代表已经连通。 */
export class InferenceController {
  private state: InferenceState = { pending: false, error: '' };
  private listeners = new Set<() => void>();
  private generation = 0;
  constructor(private readonly client: InferencePort) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<InferenceState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  private async perform(action: () => Promise<void>, error: string): Promise<boolean> {
    if (this.state.pending) {
      return false;
    }
    const generation = this.generation;
    this.publish({ pending: true, error: '' });
    try {
      await action();
      return true;
    } catch {
      if (generation === this.generation) {
        this.publish({ error });
      }
      return false;
    } finally {
      if (generation === this.generation) {
        this.publish({ pending: false });
      }
    }
  }
  dispose() {
    ++this.generation;
    this.listeners.clear();
  }
  async read() {
    return this.perform(async () => {
      const generation = this.generation;
      const config = (await this.client.callControl('inference.read', {})) as NonNullable<
        InferenceState['config']
      > & { activePull?: PullJob | null };
      if (!config || !Number.isSafeInteger(config.revision)) {
        throw new Error('INVALID_CONFIG');
      }
      if (generation === this.generation) {
        this.publish({ config, job: config.activePull ?? undefined });
      }
    }, '无法读取配置，请确认插件已启用并重新读取。');
  }
  async configure(endpoint: string) {
    if (!this.state.config) {
      return false;
    }
    return this.perform(async () => {
      const generation = this.generation;
      const config = (await this.client.callControl('inference.configure', {
        revision: this.state.config!.revision,
        endpoint,
      })) as NonNullable<InferenceState['config']>;
      if (generation === this.generation) {
        this.publish({ config, models: undefined, job: undefined });
      }
    }, '配置未保存。请检查本机 HTTP 地址，或重新读取最新配置后重试。');
  }
  async probe() {
    return this.perform(async () => {
      const generation = this.generation;
      const value = await this.client.callControl('inference.models', {});
      if (!Array.isArray(value) || value.some((one) => typeof one?.name !== 'string')) {
        throw new Error('INVALID_MODELS');
      }
      if (generation === this.generation) {
        this.publish({ models: value as LocalModel[] });
      }
    }, '无法连接本机服务。请确认服务正在运行、地址正确后重试。');
  }
  async pull(model: string) {
    return this.perform(async () => {
      const generation = this.generation;
      const job = (await this.client.callControl('inference.pull', {
        model,
        confirm: true,
      })) as PullJob;
      if (generation === this.generation) {
        this.publish({ job });
      }
    }, '拉取未能开始。请检查模型名称、服务与磁盘空间后重试。');
  }
  async status() {
    const job = this.state.job;
    const generation = this.generation;
    if (!job || job.phase !== 'pulling') {
      return;
    }
    try {
      const next = (await this.client.callControl('inference.status', {
        operationId: job.operationId,
      })) as PullJob;
      if (
        generation === this.generation &&
        this.state.job?.operationId === job.operationId &&
        this.state.job.phase === 'pulling'
      ) {
        this.publish({ job: next, error: '' });
      }
    } catch {
      if (generation === this.generation) {
        this.publish({ error: '拉取状态无法读取，请重试。重启后可重新拉取以复用服务端文件。' });
      }
    }
  }
  async cancel() {
    const job = this.state.job;
    if (!job) {
      return false;
    }
    return this.perform(async () => {
      const generation = this.generation;
      const next = (await this.client.callControl('inference.cancel', {
        operationId: job.operationId,
      })) as PullJob;
      if (generation === this.generation) {
        this.publish({ job: next, error: '' });
      }
    }, '取消结果尚未确认，请重新读取状态。');
  }
  async remove(model: string) {
    const removed = await this.perform(async () => {
      await this.client.callControl('inference.remove', { model, confirm: true });
    }, '模型未移除。服务可能正在使用此模型，或占用状态无法确认。');
    if (removed) {
      await this.probe();
    }
    return removed;
  }
}
