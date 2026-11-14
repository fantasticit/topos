import { createHash } from 'node:crypto';
import { userPrefix, WORKSPACE_BRANCH, workspacePrefix } from './scope.js';
import { pendingSettlement, settlePending, taskInstructionAttempt } from './task-lifecycle.js';
import type {
  ExternalManagerOptions,
  ExternalTask,
  TaskEvent,
  TaskInstruction,
} from './task-types.js';
import { record } from './providers/shared.js';
import { reconcileTaskObservation } from './observation.js';

class MissingTaskError extends Error {}

/** 运行时入队条件，与可缓存的执行授权分开；不进入持久化任务。 */
export interface TaskAdmissionGuard {
  readonly sourceId: string;
  assert(source: ExternalTask): void;
}
export class TaskAdmissionDenied extends Error {}

function validTaskId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9-]+$/u.test(value);
}

export function taskKey(id: string, userId: string): string {
  if (!validTaskId(id)) {
    throw new Error('外部任务标识无效。');
  }
  return `${userPrefix(userId)}/tasks/${id}.json`;
}
export function authorizationFingerprint(task: ExternalTask): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: task.id,
        userId: task.userId,
        workspaceId: task.workspaceId,
        ownerSessionId: task.ownerSessionId,
        sessionId: task.sessionId,
        profile: task.profile,
        task: task.task,
        directory: task.directory,
        permission: task.permission,
        access: task.access,
      }),
    )
    .digest('hex');
}
function parsedTask(raw: string | null): ExternalTask | undefined {
  if (raw === null) {
    return undefined;
  }
  try {
    const value = JSON.parse(raw) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as ExternalTask)
      : undefined;
  } catch {
    return undefined;
  }
}
function belongsTo(task: ExternalTask, owner?: string, workspaceId?: string): boolean {
  return (
    (workspaceId === undefined || task.workspaceId === workspaceId) &&
    (owner === undefined || task.ownerSessionId === owner || task.sessionId === owner)
  );
}

export class TaskRepository {
  public constructor(
    private readonly options: ExternalManagerOptions,
    private readonly isActive: (id: string) => boolean = () => false,
  ) {}

  public async get(id: string, owner?: string, workspaceId?: string): Promise<ExternalTask> {
    const found = await this.load(id);
    this.assertScope(found.task, owner, workspaceId);
    return found.repair ? this.repairIndex(id, owner, workspaceId) : found.task;
  }
  public async list(owner?: string, workspaceId?: string): Promise<ExternalTask[]> {
    const ids = new Set<string>();
    const prefix = userPrefix(this.options.userId);
    for (const key of await this.options.docs.list(`${prefix}/tasks`)) {
      const indexed = parsedTask(await this.options.docs.read(key));
      if (indexed !== undefined && !belongsTo(indexed, owner, workspaceId)) {
        continue;
      }
      const id = key
        .split('/')
        .at(-1)
        ?.replace(/\.json$/u, '');
      if (validTaskId(id)) {
        ids.add(id);
      }
    }
    // 已发布绑定也是任务目录，覆盖“事件与绑定成功、查询索引写失败”的窗口。
    const bindingPrefix =
      workspaceId === undefined
        ? `${prefix}/${WORKSPACE_BRANCH}`
        : workspacePrefix({ userId: this.options.userId, workspaceId });
    for (const key of await this.options.docs.list(bindingPrefix)) {
      if (!key.includes('/sessions/')) {
        continue;
      }
      const raw = await this.options.docs.read(key);
      let binding: Record<string, unknown>;
      try {
        binding = record(raw === null ? undefined : JSON.parse(raw));
      } catch {
        continue;
      }
      if (validTaskId(binding.taskId)) {
        const indexed = parsedTask(
          await this.options.docs.read(taskKey(binding.taskId, this.options.userId)),
        );
        if (indexed !== undefined && !belongsTo(indexed, owner, workspaceId)) {
          continue;
        }
        ids.add(binding.taskId);
      }
    }
    const result: ExternalTask[] = [];
    for (const id of ids) {
      try {
        const task = await this.get(id);
        if (belongsTo(task, owner, workspaceId)) {
          result.push(task);
        }
      } catch (error) {
        // 绑定可能比任务留存更久；真实存储故障仍交给调用方处理和重试。
        if (!(error instanceof MissingTaskError)) {
          throw error;
        }
      }
    }
    return result.sort((a, b) => b.createdAt - a.createdAt);
  }
  public async create(task: ExternalTask, event: TaskEvent): Promise<ExternalTask> {
    return this.exclusive(task.id, () => this.save(task, event));
  }
  public async save(task: ExternalTask, event: TaskEvent): Promise<ExternalTask> {
    this.assertScope(task);
    task = reconcileTaskObservation(task);
    await this.options.journal.append(
      task,
      event.kind === 'state' ? { ...event, data: task } : event,
    );
    await this.options.docs.write(taskKey(task.id, this.options.userId), JSON.stringify(task));
    this.options.notify(task);
    return task;
  }
  public async mutate(
    id: string,
    update: (task: ExternalTask) => Promise<ExternalTask>,
    admission?: TaskAdmissionGuard,
  ): Promise<ExternalTask> {
    // 锁内只读取追加日志中的最新事实，不递归认领同一文档锁。
    const ids = [...new Set([id, ...(admission ? [admission.sourceId] : [])])].sort();
    const locked = async (index: number): Promise<ExternalTask> => {
      const next = ids[index];
      if (next !== undefined) {
        return this.exclusive(next, () => locked(index + 1));
      }
      if (admission) {
        admission.assert((await this.load(admission.sourceId)).task);
      }
      return update((await this.load(id)).task);
    };
    return locked(0);
  }
  public async mutateOwned(
    id: string,
    owner: string,
    workspaceId: string,
    update: (task: ExternalTask) => Promise<ExternalTask>,
  ): Promise<ExternalTask> {
    return this.mutate(id, async (task) => {
      this.assertScope(task, owner, workspaceId);
      return update(task);
    });
  }
  public async patch(id: string, patch: Partial<ExternalTask>): Promise<ExternalTask> {
    return this.mutate(id, async (task) => {
      const next = { ...task, ...patch, updatedAt: Date.now(), revision: task.revision + 1 };
      return this.save(next, { kind: 'state', at: next.updatedAt, data: next });
    });
  }
  private assertScope(task: ExternalTask, owner?: string, workspaceId?: string): void {
    if (task.userId !== this.options.userId || !belongsTo(task, owner, workspaceId)) {
      throw new Error('外部任务不属于当前用户、工作区或会话。');
    }
  }
  private async load(id: string): Promise<{ task: ExternalTask; repair: boolean }> {
    const indexed = parsedTask(await this.options.docs.read(taskKey(id, this.options.userId)));
    const snapshot = await this.options.journal.snapshot(id);
    const task = snapshot ?? indexed;
    if (task === undefined || task.id !== id) {
      throw new MissingTaskError('找不到指定的外部任务。');
    }
    this.assertScope(task);
    return {
      task,
      repair:
        indexed === undefined ||
        (snapshot !== undefined && JSON.stringify(snapshot) !== JSON.stringify(indexed)),
    };
  }
  private async repairIndex(
    id: string,
    owner?: string,
    workspaceId?: string,
  ): Promise<ExternalTask> {
    let removed: readonly TaskInstruction[] = [];
    const restored = await this.exclusive(id, async () => {
      const found = await this.load(id);
      this.assertScope(found.task, owner, workspaceId);
      if (!found.repair) {
        return found.task;
      }
      const task = found.task;
      const managed =
        this.isActive(id) ||
        (task.lifecycleId !== this.options.lifecycleId &&
          task.ownerPid !== undefined &&
          this.options.ownerAlive(task.ownerPid));
      if (
        !managed &&
        !task.deliveryBlocked &&
        (['running', 'queued', 'awaiting-authorization'].includes(task.status) ||
          task.queue.length > 0)
      ) {
        removed = [...task.queue, ...(task.current === undefined ? [] : [task.current])];
        const next = { ...task };
        delete next.current;
        delete next.workAttempt;
        return this.save(
          {
            ...next,
            status: 'interrupted',
            queue: [],
            settlements: [
              ...(task.settlements ?? []),
              ...removed.map((instruction) =>
                pendingSettlement(
                  instruction,
                  'cancelled',
                  taskInstructionAttempt(task, instruction),
                ),
              ),
            ],
            error: '任务索引已恢复，上次提交状态无法确认。请重新授权并提交后续指令。',
            revision: task.revision + 1,
            updatedAt: Date.now(),
            cancellationVersion: (task.cancellationVersion ?? 0) + 1,
          },
          { kind: 'state', at: Date.now() },
        );
      }
      await this.options.docs.write(taskKey(id, this.options.userId), JSON.stringify(task));
      return task;
    });
    if (removed.length > 0) {
      const work = await (this.options.repairWork ?? this.options.work)(restored);
      await settlePending(this, restored, work);
      await this.options.audit(restored, 'external-agent.index.recovered', 'failed');
    }
    return removed.length > 0 ? this.get(id, owner, workspaceId) : restored;
  }
  private exclusive<T>(id: string, action: () => Promise<T>): Promise<T> {
    const exclusive = this.options.docs.runExclusive;
    if (exclusive === undefined) {
      throw new Error('外部任务需要支持跨进程互斥的文档存储。');
    }
    return exclusive.call(
      this.options.docs,
      taskKey(id, this.options.userId),
      action,
    ) as Promise<T>;
  }
}
