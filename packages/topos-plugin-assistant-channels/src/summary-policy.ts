import { createHash } from 'node:crypto';
import {
  userDataDocKey,
  type PluginAgentAccess,
  type PlatformTerminalCursor,
  type PlatformRunTerminal,
} from '@topos/plugin-node-api';
import type { ConnectorEngine } from './engine.js';
import { allowedTarget, deliveryOf } from './engine-records.js';

export interface SummaryPolicy {
  id: string;
  revision: number;
  workspaceId: string;
  bindingId: string;
  enabled: boolean;
  events: ('completed' | 'failed')[];
  content: 'status-only';
  createdAt: number;
  updatedAt: number;
  cursor?: PlatformTerminalCursor;
  issue?: 'target-unavailable' | 'terminal-read-failed' | 'persistence-failed';
}
export interface SummaryMetadata {
  policyId: string;
  policyRevision: number;
  source: PlatformRunTerminal;
}
interface Documents {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  runExclusive?<T>(key: string, work: () => Promise<T>): Promise<T>;
}
interface SummaryOptions {
  docs: Documents;
  userId: string;
  engine: ConnectorEngine;
  agent: PluginAgentAccess;
  requireWorkspace(id: string): Promise<unknown>;
}
interface SummaryDocument {
  version: 1;
  policies: SummaryPolicy[];
}
const queues = new WeakMap<Documents, Promise<unknown>>();

function stringField(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('摘要设置缺少必要字段，请重新选择目标。');
  }
  return value;
}
function eventsOf(raw: unknown): SummaryPolicy['events'] {
  if (!Array.isArray(raw) || raw.some((one) => one !== 'completed' && one !== 'failed')) {
    throw new Error('摘要通知范围无效，请重新选择。');
  }
  return [...new Set(raw)] as SummaryPolicy['events'];
}
function outcomeOf(status: string): 'completed' | 'failed' | undefined {
  if (status === 'ok') {
    return 'completed';
  }
  return ['error', 'max_turns', 'truncated', 'unknown_stop'].includes(status)
    ? 'failed'
    : undefined;
}
function deliveryPrefix(id: string): string {
  return `summary:${createHash('sha256').update(id).digest('hex')}:`;
}

function terminalSource(source: PlatformRunTerminal): PlatformRunTerminal {
  return {
    workspaceId: source.workspaceId,
    sessionId: source.sessionId,
    runId: source.runId,
    seq: source.seq,
    status: source.status,
    ...(source.inputId === undefined ? {} : { inputId: source.inputId }),
    ...(source.settledAt === undefined ? {} : { settledAt: source.settledAt }),
    ...(source.interruptedBy === undefined ? {} : { interruptedBy: source.interruptedBy }),
  };
}

function validateCursor(cursor: PlatformTerminalCursor, workspaceId: string): void {
  if (cursor === null || cursor.version !== 1 || cursor.workspaceId !== workspaceId) {
    throw new Error('摘要游标作用域无效。');
  }
  if (
    typeof cursor.positions !== 'object' ||
    cursor.positions === null ||
    Array.isArray(cursor.positions)
  ) {
    throw new Error('摘要游标格式无效。');
  }
  if (Object.values(cursor.positions).some((one) => !Number.isSafeInteger(one) || one < 0)) {
    throw new Error('摘要游标序号无效。');
  }
}

class SummaryService {
  private readonly key: string;
  constructor(private readonly options: SummaryOptions) {
    this.key = userDataDocKey(this.options.userId, 'connectors', 'summary-policies.json');
    options.engine.summaryAllowed = async (delivery) => {
      const policy = (await this.read()).policies.find(
        (one) => one.id === delivery.summary?.policyId,
      );
      return (
        policy !== undefined &&
        policy.enabled &&
        policy.bindingId === delivery.bindingId &&
        policy.workspaceId === delivery.summary?.source.workspaceId
      );
    };
  }
  readonly exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = (queues.get(this.options.docs) ?? Promise.resolve()).then(
      () => this.options.docs.runExclusive?.(this.key, work) ?? work(),
    );
    queues.set(
      this.options.docs,
      next.catch(() => undefined),
    );
    return next;
  };
  readonly read = async (): Promise<SummaryDocument> => {
    const text = await this.options.docs.read(this.key);
    if (text === null) {
      return { version: 1, policies: [] };
    }
    const document = JSON.parse(text) as SummaryDocument;
    if (document.version !== 1 || !Array.isArray(document.policies)) {
      throw new Error('摘要策略记录无法读取，请核对本地数据后重试。');
    }
    for (const policy of document.policies) {
      stringField(policy as unknown as Record<string, unknown>, 'id');
      stringField(policy as unknown as Record<string, unknown>, 'workspaceId');
      stringField(policy as unknown as Record<string, unknown>, 'bindingId');
      eventsOf(policy.events);
      if (
        !Number.isSafeInteger(policy.revision) ||
        policy.revision < 1 ||
        policy.content !== 'status-only'
      ) {
        throw new Error('摘要策略格式无效。');
      }
      if (
        typeof policy.enabled !== 'boolean' ||
        !Number.isFinite(policy.createdAt) ||
        !Number.isFinite(policy.updatedAt)
      ) {
        throw new Error('摘要策略状态无效，请核对本地数据。');
      }
      if (policy.cursor !== undefined) {
        validateCursor(policy.cursor, policy.workspaceId);
      }
    }
    return document;
  };
  readonly write = (document: SummaryDocument) =>
    this.options.docs.write(this.key, JSON.stringify(document));
  readonly target = async (policy: Pick<SummaryPolicy, 'workspaceId' | 'bindingId'>) => {
    await this.options.requireWorkspace(policy.workspaceId);
    const state = await this.options.engine.store.read();
    const binding = state.bindings.find((one) => one.id === policy.bindingId);
    const connection = state.connections.find((one) => one.id === binding?.connectionId);
    if (
      binding?.workspaceId !== policy.workspaceId ||
      connection?.workspaceId !== policy.workspaceId
    ) {
      throw new Error('摘要目标不属于当前工作区，请重新选择。');
    }
    if (!allowedTarget(connection, binding) || !connection.send || connection.suspended) {
      throw new Error('摘要目标尚未获准发送，请检查连接设置。');
    }
    const adapter = this.options.engine.tryAdapter(connection.provider);
    if (
      adapter === undefined ||
      connection.health !== 'ready' ||
      (await this.options.engine.store.readSecret(connection.id)) === undefined
    ) {
      throw new Error('消息通道尚未连接，请完成连接配置后重试。');
    }
    if (adapter.definition.capabilities.sendProactive === 'unsupported') {
      throw new Error('当前消息通道不支持主动通知，请选择其他消息通道。');
    }
    return { binding, connection, adapter };
  };
  readonly cancel = (policy: SummaryPolicy) =>
    this.options.engine.cancelDeliveries(policy.bindingId, deliveryPrefix(policy.id));
  readonly save = (raw: Record<string, unknown>, signal?: AbortSignal) =>
    this.exclusive(async () => {
      signal?.throwIfAborted();
      const document = await this.read();
      const id = stringField(raw, 'id');
      const prior = document.policies.find((one) => one.id === id);
      if (raw.expectedRevision !== (prior?.revision ?? 0)) {
        throw new Error('摘要策略已更新，请刷新后重试。');
      }
      if (typeof raw.enabled !== 'boolean') {
        throw new Error('摘要开关无效。');
      }
      const policy: SummaryPolicy = {
        id,
        revision: (prior?.revision ?? 0) + 1,
        workspaceId: stringField(raw, 'workspaceId'),
        bindingId: stringField(raw, 'bindingId'),
        enabled: raw.enabled,
        events: eventsOf(raw.events),
        content: 'status-only',
        createdAt: prior?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      if (policy.enabled) {
        if (this.options.agent.readTerminals === undefined) {
          throw new Error('当前宿主不支持可恢复通知，请更新宿主后重试。');
        }
        await this.target(policy);
        const unchanged = prior?.enabled && prior.workspaceId === policy.workspaceId;
        policy.cursor =
          unchanged && prior.cursor !== undefined
            ? prior.cursor
            : (
                await this.options.agent.readTerminals({
                  workspaceId: policy.workspaceId,
                  from: 'latest',
                  ...(signal === undefined ? {} : { signal }),
                })
              ).cursor;
      }
      document.policies = [...document.policies.filter((one) => one.id !== id), policy];
      signal?.throwIfAborted();
      await this.write(document);
      if (prior !== undefined) {
        await this.cancel(prior);
      }
      return policy;
    });
  readonly remove = (raw: Record<string, unknown>, signal?: AbortSignal) =>
    this.exclusive(async () => {
      signal?.throwIfAborted();
      const document = await this.read();
      const id = stringField(raw, 'id');
      const prior = document.policies.find((one) => one.id === id);
      if (prior === undefined) {
        return { removed: false };
      }
      if (raw.expectedRevision !== prior.revision) {
        throw new Error('摘要策略已更新，请刷新后重试。');
      }
      document.policies = document.policies.filter((one) => one.id !== id);
      signal?.throwIfAborted();
      await this.write(document);
      await this.cancel(prior);
      return { removed: true };
    });
  readonly enqueue = async (policy: SummaryPolicy, source: PlatformRunTerminal) => {
    const outcome = outcomeOf(source.status);
    if (
      source.workspaceId !== policy.workspaceId ||
      outcome === undefined ||
      !policy.events.includes(outcome)
    ) {
      return;
    }
    const { binding, connection, adapter } = await this.target(policy);
    const suffix = createHash('sha256')
      .update(
        JSON.stringify([
          this.options.userId,
          source.workspaceId,
          source.sessionId,
          source.inputId ?? source.runId,
        ]),
      )
      .digest('hex');
    const id = `${deliveryPrefix(policy.id)}${suffix}`;
    // 状态摘要只用结构化终态；不读取结果正文、附件或任务标题。
    const statusText =
      outcome === 'completed' ? '任务已完成。' : '任务执行失败，请在应用中查看运行记录。';
    const text =
      source.settledAt !== undefined && Number.isFinite(source.settledAt)
        ? `${statusText}\n结束时间：${new Date(source.settledAt).toISOString()}`
        : statusText;
    await this.options.engine.store.update((state) => {
      if (state.deliveries.some((one) => one.id === id)) {
        return;
      }
      state.deliveries.push({
        ...deliveryOf(connection, binding.id, text, id, adapter.textLimit),
        summary: {
          policyId: policy.id,
          policyRevision: policy.revision,
          source: terminalSource(source),
        },
      });
    });
  };
  readonly tick = () =>
    this.exclusive(async () => {
      const document = await this.read();
      for (const policy of document.policies) {
        if (!policy.enabled || this.options.agent.readTerminals === undefined) {
          await this.cancel(policy);
          continue;
        }
        try {
          await this.pollPolicy(policy);
        } catch {
          policy.issue = 'persistence-failed';
        }
        await this.write(document);
      }
    });
  private async pollPolicy(policy: SummaryPolicy): Promise<void> {
    try {
      await this.target(policy);
    } catch {
      policy.issue = 'target-unavailable';
      return;
    }
    const readTerminals = this.options.agent.readTerminals;
    if (readTerminals === undefined) {
      policy.issue = 'terminal-read-failed';
      return;
    }
    let page;
    try {
      page = await readTerminals({
        workspaceId: policy.workspaceId,
        ...(policy.cursor === undefined ? { from: 'latest' as const } : { cursor: policy.cursor }),
      });
    } catch {
      policy.issue = 'terminal-read-failed';
      return;
    }
    for (const source of page.terminals) {
      await this.enqueue(policy, source);
    }
    policy.cursor = page.cursor;
    delete policy.issue;
  }
  readonly list = async () => ({
    policies: (await this.read()).policies,
    available: this.options.agent.readTerminals !== undefined,
  });
}

export function createSummaryService(options: SummaryOptions) {
  return new SummaryService(options);
}
