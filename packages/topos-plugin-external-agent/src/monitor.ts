import type { AgentProfile, ProviderUsage } from './ports.js';
import type { ExternalAgentObservation } from './observation.js';
import type { ExternalTask } from './task-types.js';
import { createExternalMonitorChangeFeed } from './monitor-change-feed.js';

export interface ExternalMonitorItem {
  readonly isolated?: boolean;
  readonly instructionId?: string;
  readonly id: string;
  readonly workspaceId: string;
  readonly ownerSessionId: string;
  readonly ownerTitle?: string;
  readonly profile: AgentProfile;
  readonly title: string;
  readonly status: ExternalTask['status'];
  readonly revision: number;
  readonly updatedAt: number;
  readonly queued: number;
  readonly observation?: ExternalAgentObservation;
  readonly needsAttention: boolean;
  readonly usage?: ProviderUsage & { readonly complete: boolean };
}
export interface MonitorQuery {
  readonly epoch?: string;
  readonly after?: number;
  readonly cursor?: string;
  readonly limit?: number;
}
export interface MonitorSnapshot {
  readonly epoch: string;
  readonly version: number;
  readonly reset: boolean;
  readonly items: readonly ExternalMonitorItem[];
  readonly total: number;
  readonly nextCursor?: string;
}
interface WorkspaceView {
  readonly rows: Map<string, ExternalMonitorItem>;
  readonly changes: { version: number; id: string }[];
  version: number;
  loadedAt?: number;
  loading?: Promise<void>;
}

/** 索引只保留监控摘要；变更窗口只存标识，避免复制整份轮次历史。 */
export function createExternalMonitor(
  epoch: string,
  load: (workspaceId: string) => Promise<readonly ExternalTask[]>,
  changed: (workspaceId: string, version: number) => void = () => {},
  ownerTitle: (sessionId: string) => string | undefined = () => undefined,
) {
  const workspaces = new Map<string, WorkspaceView>();
  const changes = createExternalMonitorChangeFeed(epoch);
  const viewOf = (workspaceId: string) => {
    let view = workspaces.get(workspaceId);
    if (!view) {
      view = { rows: new Map(), changes: [], version: 0 };
      workspaces.set(workspaceId, view);
    }
    return view;
  };
  const record = (task: ExternalTask) => {
    const view = viewOf(task.workspaceId);
    if ((view.rows.get(task.id)?.revision ?? -1) >= task.revision) {
      return;
    }
    view.rows.set(task.id, monitorItem(task, ownerTitle(task.ownerSessionId)));
    view.version++;
    view.changes.push({ version: view.version, id: task.id });
    if (view.changes.length > 256) {
      view.changes.splice(0, view.changes.length - 256);
    }
    changed(task.workspaceId, view.version);
    changes.publish(task.workspaceId, view.version);
  };
  return {
    record,
    subscribe: changes.subscribe,
    async read(workspaceId: string, query: MonitorQuery): Promise<MonitorSnapshot> {
      validateQuery(query);
      const view = viewOf(workspaceId);
      if (view.loadedAt === undefined || Date.now() - view.loadedAt >= 5000) {
        view.loading ??= load(workspaceId)
          .then((tasks) => {
            for (const task of tasks) {
              if (task.workspaceId === workspaceId) {
                record(task);
              }
            }
            view.loadedAt = Date.now();
          })
          .finally(() => {
            delete view.loading;
          });
        await view.loading;
      }
      return snapshotOf(epoch, view, query);
    },
    clear() {
      workspaces.clear();
    },
  };
}

function validateQuery(query: MonitorQuery) {
  if (query.after !== undefined && query.cursor !== undefined) {
    throw new Error('增量查询不能同时指定分页位置。');
  }
  if (query.after !== undefined && (!Number.isSafeInteger(query.after) || query.after < 0)) {
    throw new Error('监控版本无效。');
  }
  if (
    query.limit !== undefined &&
    (!Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 100)
  ) {
    throw new Error('每页数量必须为 1 至 100。');
  }
}

function snapshotOf(epoch: string, view: WorkspaceView, query: MonitorQuery): MonitorSnapshot {
  if (query.epoch !== undefined && query.epoch !== epoch) {
    return snapshotOf(epoch, view, query.limit === undefined ? {} : { limit: query.limit });
  }
  const limit = query.limit ?? 50;
  const delta =
    query.after !== undefined &&
    query.epoch === epoch &&
    query.after <= view.version &&
    query.after >= (view.changes[0]?.version ?? 1) - 1;
  const ids = delta
    ? new Set(
        view.changes.filter((change) => change.version > query.after!).map((change) => change.id),
      )
    : undefined;
  const rows = [...view.rows.values()]
    .filter((row) => (ids ? ids.has(row.id) : !query.cursor || row.id > query.cursor))
    .sort((a, b) => {
      if (a.id === b.id) {
        return 0;
      }
      return a.id < b.id ? -1 : 1;
    });
  // 增量窗口超过单页时回退快照，不能悄悄丢掉后半页变化。
  if (delta && rows.length > 100) {
    return snapshotOf(epoch, view, { limit });
  }
  const items = delta ? rows : rows.slice(0, limit);
  return {
    epoch,
    version: view.version,
    reset: !delta && !query.cursor,
    items,
    total: view.rows.size,
    ...(!delta && rows.length > limit ? { nextCursor: items.at(-1)!.id } : {}),
  };
}

function monitorItem(task: ExternalTask, title: string | undefined): ExternalMonitorItem {
  const units = [...(task.turns ?? []), ...(task.continuations ?? [])];
  const usages = units.flatMap((unit) => (unit.usage ? [unit.usage] : []));
  const usage = usages.length
    ? usages.reduce(
        (sum, one) => ({
          inputTokens: sum.inputTokens + one.inputTokens,
          outputTokens: sum.outputTokens + one.outputTokens,
          cachedInputTokens: sum.cachedInputTokens + one.cachedInputTokens,
          cacheWriteInputTokens: sum.cacheWriteInputTokens + one.cacheWriteInputTokens,
        }),
        { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 },
      )
    : undefined;
  return {
    id: task.id,
    workspaceId: task.workspaceId,
    ownerSessionId: task.ownerSessionId,
    ...(title ? { ownerTitle: title } : {}),
    profile: task.profile,
    title: monitorTitle(task),
    ...(task.directory?.isolated || task.directory?.git ? { isolated: true } : {}),
    status: task.status,
    revision: task.revision,
    updatedAt: task.updatedAt,
    queued: task.queue.length,
    ...(task.lastInstruction ? { instructionId: task.lastInstruction.id } : {}),
    ...(task.observation ? { observation: task.observation } : {}),
    needsAttention:
      task.deliveryBlocked === true ||
      task.status === 'awaiting-authorization' ||
      (task.handoffs?.some((entry) => entry.status === 'uncertain' || entry.status === 'failed') ??
        false),
    ...(usage
      ? { usage: { ...usage, complete: units.every((unit) => unit.usage !== undefined) } }
      : {}),
  };
}

function monitorTitle(task: ExternalTask): string {
  const text =
    task.current?.sourceText ?? task.current?.text ?? task.lastInstruction?.text ?? task.task;
  try {
    const value = JSON.parse(text) as { instruction?: unknown; source?: unknown };
    if (value?.source && typeof value.instruction === 'string') {
      return value.instruction.slice(0, 160);
    }
  } catch {
    /* 普通用户指令不是 JSON。 */
  }
  return text.slice(0, 160);
}
