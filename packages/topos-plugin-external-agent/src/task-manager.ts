import { workspacePrefix, scopeKey } from './scope.js';
import { randomUUID } from 'node:crypto';
import type { WorkExecutor } from '@topos/plugin-work';
import { requiredText } from './config.js';
import { TaskRepository, authorizationFingerprint } from './task-repository.js';
import type { TaskAdmissionGuard } from './task-repository.js';
import { admitNewTask } from './task-admission.js';
import type {
  AuthorizeTask,
  DispatchExternalTask,
  ExternalManagerOptions,
  ExternalTask,
  TaskInstruction,
} from './task-types.js';
import { createInstructionWork } from './task-work.js';
import { executeInstruction } from './task-execution.js';
import { EXTERNAL_QUEUE_PROMOTION } from './task-types.js';
import { recoverHandoffs } from './handoff-recovery.js';
import {
  failInstruction,
  interruptOwnedTasks,
  reconcileTerminalWork,
  settlePending,
} from './task-lifecycle.js';
import {
  ExternalWorkExecutionMap,
  externalWorkExecution,
  type ActiveExternalExecution,
} from './work-execution.js';
import { scheduleInstruction } from './task-scheduling.js';
import type { DifferencePreview } from './workspace.js';
import { TaskReviewLeases } from './task-review-leases.js';

export class ExternalManager {
  public readonly repository: TaskRepository;
  private readonly grants = new Map<string, string>();
  private readonly active = new ExternalWorkExecutionMap<ActiveExternalExecution>();
  private readonly starting = new ExternalWorkExecutionMap<Promise<void>>();
  private readonly scheduled = new ExternalWorkExecutionMap<Promise<void>>();
  public readonly editing = new Map<string, string>();
  private disposed = false;
  private readonly reviews = new TaskReviewLeases();
  public readonly executor: WorkExecutor = {
    start: (item) => {
      const identity = externalWorkExecution(item);
      const id = identity.taskId;
      const instructionId = identity.instructionId;
      if (this.active.matchesOrThrow(item, '同一外部任务已有另一条指令在执行。')) {
        return;
      }
      const abort = new AbortController();
      const done = executeInstruction(this, id, instructionId, abort.signal, item)
        .catch((error: unknown) => failInstruction(this.repository, this.options, id, error, item))
        .finally(() => {
          this.active.delete(id);
        });
      this.active.set(id, identity, { abort, done });
      // 后台委派不一定有 wait 消费者；保留 done 的失败供等待方读取，同时观察拒绝。
      void done.catch(() => undefined);
    },
    isRunning: (item) =>
      this.active.matches(item) || this.starting.matches(item) || this.scheduled.matches(item),
    cancel: async (item) => {
      const active = this.active.match(item);
      if (active === undefined || active.value.abort.signal.aborted) {
        return;
      }
      const task = await this.repository.get(active.execution.taskId);
      if (task.current?.id !== active.execution.instructionId) {
        return;
      }
      const current = this.active.match(item);
      if (current?.value !== active.value) {
        return;
      }
      active.value.abort.abort();
    },
  };
  public constructor(public readonly options: ExternalManagerOptions) {
    this.repository = new TaskRepository(options, (id) => this.active.has(id));
  }

  public async dispatch(
    request: DispatchExternalTask,
    authorize: AuthorizeTask,
    admission?: TaskAdmissionGuard,
  ): Promise<ExternalTask> {
    if (this.disposed) {
      throw new Error('外部任务管理器已关闭。');
    }
    if (!request.profile.enabled) {
      throw new Error('指定的 Agent 运行时已停用。');
    }
    const text = requiredText(request.text, '任务内容');
    const id = randomUUID();
    const directory = await this.options.workspace.prepare(id, request.project);
    const at = Date.now();
    const task: ExternalTask = {
      ...(request.origin === undefined ? {} : { origin: request.origin }),
      ...(request.member === undefined ? {} : { member: request.member }),
      ...(request.delivery === undefined ? {} : { delivery: request.delivery }),
      userId: this.options.userId,
      id,
      ownerSessionId: request.ownerSessionId,
      sessionId: request.sessionId,
      workspaceId: request.workspaceId,
      profile: structuredClone(request.profile),
      // 档位随任务存下：追加的那一句用的是同一档（见 `ExternalTask.access`）。
      ...(request.access === undefined ? {} : { access: structuredClone(request.access) }),
      task: text,
      directory,
      permission: 'unrestricted-task',
      createdAt: at,
      lastSubmittedAt: at,
      updatedAt: at,
      revision: 1,
      ownerPid: this.options.pid,
      lifecycleId: this.options.lifecycleId,
      status: 'awaiting-authorization',
      queue: [
        {
          id: randomUUID(),
          workId: randomUUID(),
          text,
          at,
          ...(request.inputId === undefined ? {} : { inputId: request.inputId }),
          ...(request.chain === undefined ? {} : { chain: request.chain }),
        },
      ],
    };
    await this.repository.create(task, { kind: 'state', at, data: task });
    await this.options.journal.append(task, {
      kind: 'submitted',
      text,
      at,
      ...(request.inputId === undefined ? {} : { inputId: request.inputId }),
    });
    if (!(await this.authorize(task, authorize))) {
      return this.repository.patch(id, { status: 'cancelled', queue: [] });
    }
    const queued = await admitNewTask(this, task, admission);
    await this.next(queued);
    return this.repository.get(id);
  }

  public async authorize(
    task: ExternalTask,
    authorize: AuthorizeTask,
    instruction?: string,
  ): Promise<boolean> {
    this.assertOwner(task);
    const fingerprint = authorizationFingerprint(task);
    if (this.grants.get(task.id) === fingerprint) {
      return true;
    }
    await this.options.audit(task, 'external-agent.authorization.requested', 'succeeded');
    const approved = await authorize({
      task: structuredClone(task),
      fingerprint,
      ...(instruction === undefined ? {} : { instruction }),
    });
    const allowed = approved && !this.disposed;
    // 授权期间档案或绑定被替换时，旧答复不可用于新参数。
    const current = await this.repository.get(task.id);
    if (authorizationFingerprint(current) !== fingerprint || current.revision !== task.revision) {
      throw new Error('任务参数已变化，请重新核对并授权。');
    }
    await this.options.audit(
      task,
      'external-agent.authorization.resolved',
      allowed ? 'approved' : 'denied',
    );
    await this.options.journal.append(task, {
      kind: 'authorization',
      at: Date.now(),
      data: { fingerprint, allowed },
    });
    if (allowed) {
      this.grants.set(task.id, fingerprint);
    }
    return allowed;
  }

  public authorized(task: ExternalTask): boolean {
    return !this.disposed && this.grants.get(task.id) === authorizationFingerprint(task);
  }

  public assertOwner(task: ExternalTask): void {
    if (this.disposed) {
      throw new Error('外部任务管理器已关闭。');
    }
    if (
      task.lifecycleId !== this.options.lifecycleId &&
      task.ownerPid !== undefined &&
      this.options.ownerAlive(task.ownerPid) &&
      ['running', 'queued', 'awaiting-authorization'].includes(task.status)
    ) {
      throw new Error('该任务仍由另一个宿主管理，请在原宿主中继续或停止执行。');
    }
  }

  public isExecuting(id: string): boolean {
    return this.active.has(id) || this.starting.has(id) || this.scheduled.has(id);
  }

  public async next(task: ExternalTask): Promise<void> {
    const instruction = task.queue.find((entry) => entry.id !== this.editing.get(task.id));
    if (
      instruction === undefined ||
      task.status === 'cancelled' ||
      task.deliveryBlocked ||
      this.disposed
    ) {
      return;
    }
    await scheduleInstruction(
      {
        repository: this.repository,
        options: this.options,
        active: this.active,
        starting: this.starting,
        scheduled: this.scheduled,
        next: (latest) => this.next(latest),
      },
      task,
      instruction,
    );
  }

  public async send(
    id: string,
    owner: string,
    text: string,
    authorize: AuthorizeTask,
    inputId?: string,
    workspaceId?: string,
    sourceText?: string,
    chain?: TaskInstruction['chain'],
    admission?: TaskAdmissionGuard,
  ): Promise<ExternalTask> {
    let task = await this.repository.get(id, owner, workspaceId);
    this.assertOwner(task);
    if (task.deliveryBlocked) {
      throw new Error('上次指令的接收结果无法确认，请检查执行记录并明确恢复后再继续。');
    }
    const active = this.active.get(id);
    if (active?.abort.signal.aborted === true) {
      await active.done;
      task = await this.repository.get(id, owner, workspaceId);
    }
    task = await isolateLegacyTask(this, task, () => this.active.has(id));
    const instruction = {
      ...(chain === undefined ? {} : { chain }),
      ...(inputId === undefined ? {} : { inputId }),
      id: randomUUID(),
      workId: randomUUID(),
      text: requiredText(text, '追加指令'),
      ...(sourceText === undefined ? {} : { sourceText: requiredText(sourceText, '追加指令') }),
      at: Date.now(),
    };
    await this.options.journal.append(task, {
      kind: 'submitted',
      text: instruction.text,
      at: instruction.at,
      instructionId: instruction.id,
      ...(inputId === undefined ? {} : { inputId }),
    });
    if (!(await this.authorize(task, authorize, text))) {
      throw new Error('外部任务未获授权。');
    }
    const next = await this.repository.mutate(
      id,
      async (latest) => {
        this.assertOwner(latest);
        if (!this.authorized(latest) || latest.cancellationVersion !== task.cancellationVersion) {
          throw new Error('任务已停止或授权已失效，请重新提交指令。');
        }
        const workItem = await createInstructionWork(
          await this.options.work(latest),
          latest,
          instruction,
        );
        const persistedInstruction = { ...instruction, workItem };
        return this.repository.save(
          {
            ...latest,
            queue: [...latest.queue, persistedInstruction],
            lastSubmittedAt: instruction.at,
            status: this.active.has(id) ? latest.status : 'queued',
            ownerPid: this.options.pid,
            lifecycleId: this.options.lifecycleId,
            revision: latest.revision + 1,
            updatedAt: Date.now(),
          },
          { kind: 'state', at: Date.now(), data: { queued: instruction } },
        );
      },
      admission,
    );
    await this.next(next);
    return this.repository.get(id);
  }

  public async wait(
    id: string,
    owner: string,
    signal?: AbortSignal,
    workspaceId?: string,
  ): Promise<ExternalTask> {
    await this.repository.get(id, owner, workspaceId);
    for (;;) {
      const pending = this.active.get(id)?.done ?? this.starting.get(id) ?? this.scheduled.get(id);
      if (pending === undefined || signal?.aborted === true) {
        return this.repository.get(id);
      }
      if (signal === undefined) {
        await pending;
      } else {
        await waitOrAbort(pending, signal);
      }
      const next = await this.repository.get(id);
      if (next.queue.length > 0 && !this.active.has(id)) {
        await this.next(next);
      }
    }
  }

  public async cancel(id: string, owner: string, workspaceId?: string): Promise<ExternalTask> {
    const task = await this.repository.get(id, owner, workspaceId);
    this.assertOwner(task);
    this.editing.delete(id);
    this.reviews.abort(id);
    this.active.get(id)?.abort.abort();
    const cancelled = await this.repository.mutate(id, async (latest) => {
      this.assertOwner(latest);
      return this.repository.save(
        {
          ...latest,
          status: 'cancelled',
          queue: [],
          settlements: [
            ...(latest.settlements ?? []),
            ...latest.queue.map((instruction) => ({
              instruction,
              status: 'cancelled' as const,
              ...(instruction.workItem === undefined ? {} : { attempt: instruction.workItem }),
            })),
          ],
          cancellationVersion: (latest.cancellationVersion ?? 0) + 1,
          revision: latest.revision + 1,
          updatedAt: Date.now(),
        },
        { kind: 'state', at: Date.now(), data: { status: 'cancelled', queue: [] } },
      );
    });
    const work = await this.options.work(task);
    await settlePending(this.repository, cancelled, work);
    await this.options.audit(task, 'external-agent.cancel', 'succeeded');
    return cancelled;
  }

  public async promote(id: string, owner: string): Promise<void> {
    this.assertOwner(await this.repository.get(id, owner));
    const active = this.active.get(id);
    active?.abort.abort(EXTERNAL_QUEUE_PROMOTION);
    await active?.done;
    const task = await this.repository.patch(id, { status: 'queued' });
    await this.next(task);
  }

  public async inbox(
    owner: string,
    workspaceId: string,
  ): Promise<readonly Record<string, unknown>[]> {
    const result: Record<string, unknown>[] = [];
    for (const key of await this.options.docs.list(
      `${workspacePrefix({ userId: this.options.userId, workspaceId })}/inbox/${scopeKey(owner)}`,
    )) {
      const raw = await this.options.docs.read(key);
      if (raw !== null) {
        result.push({ ...(JSON.parse(raw) as Record<string, unknown>), key });
      }
    }
    return result;
  }

  public async merge(
    id: string,
    owner: string,
    fingerprint: string,
    targetBranch?: string,
    workspaceId?: string,
  ): Promise<{ conflict: boolean }> {
    return this.withStableWorkspace(id, owner, workspaceId, async (task) => {
      const result = await this.options.workspace.merge(task.directory, fingerprint, targetBranch);
      const outcome = result.conflict ? 'failed' : 'succeeded';
      await this.options.audit(task, 'external-agent.merge', outcome);
      await this.options.journal.append(task, { kind: 'merge', at: Date.now(), data: result });
      return result;
    });
  }

  public async diff(
    id: string,
    owner: string,
    targetBranch?: string,
    workspaceId?: string,
  ): Promise<DifferencePreview> {
    return this.withStableWorkspace(id, owner, workspaceId, (task) =>
      this.options.workspace.diff(task.directory, targetBranch),
    );
  }

  private async withStableWorkspace<T>(
    id: string,
    owner: string,
    workspaceId: string | undefined,
    action: (task: ExternalTask) => Promise<T>,
  ): Promise<T> {
    const initial = await this.repository.get(id, owner, workspaceId);
    if (initial.directory.git === undefined) {
      throw new Error('当前任务没有 Git 工作树。');
    }
    if (this.reviews.has(id)) {
      throw new Error('该任务正在审阅或合入，请等待完成。');
    }
    this.assertOwner(initial);
    if (
      this.active.has(id) ||
      initial.queue.length > 0 ||
      ['running', 'awaiting-authorization'].includes(initial.status)
    ) {
      throw new Error('请先停止任务，再审阅或合入。');
    }
    const review = this.reviews.open(id);
    const timeout = setTimeout(() => review.abort(), 30_000);
    let result!: T;
    try {
      await this.options.workspace.exclusive(initial.directory, review.signal, async () => {
        await this.repository.mutate(id, async (task) => {
          this.assertOwner(task);
          if (
            review.signal.aborted ||
            task.revision !== initial.revision ||
            this.active.has(id) ||
            task.queue.length > 0 ||
            task.status === 'running' ||
            task.status === 'awaiting-authorization'
          ) {
            throw new Error('请先停止任务，再审阅或合入。');
          }
          clearTimeout(timeout);
          result = await action(task);
          return task;
        });
      });
    } finally {
      clearTimeout(timeout);
      review.finish();
    }
    return result;
  }

  public async dispose(): Promise<void> {
    this.stopAccepting();
    try {
      await interruptOwnedTasks(
        this.repository,
        this.options,
        (task) => task.lifecycleId === this.options.lifecycleId,
        '宿主已退出，未执行的指令已取消。请重新授权并提交后续指令。',
      );
    } finally {
      await Promise.all([
        ...[...this.active.values()].map((active) => active.done),
        ...this.reviews.pending(),
      ]);
      this.grants.clear();
    }
  }

  public stopAccepting(): void {
    this.disposed = true;
    this.reviews.abortAll();
    for (const active of this.active.values()) {
      active.abort.abort();
    }
  }

  public async recover(): Promise<void> {
    await interruptOwnedTasks(
      this.repository,
      this.options,
      (task) =>
        !this.active.has(task.id) &&
        (task.ownerPid === undefined || !this.options.ownerAlive(task.ownerPid)),
      '上次执行已中断。原会话与工作目录已保留；请重新授权并提交后续指令。',
    );
    await reconcileTerminalWork(this.repository, this.options);
    await recoverHandoffs(this.repository, this.options.lifecycleId, this.options.ownerAlive);
  }
}

async function waitOrAbort(done: Promise<void>, signal: AbortSignal): Promise<void> {
  let resolve!: () => void;
  const aborted = new Promise<void>((finish) => {
    resolve = finish;
  });
  signal.addEventListener('abort', resolve, { once: true });
  try {
    if (signal.aborted) {
      return;
    }
    await Promise.race([done, aborted]);
  } finally {
    signal.removeEventListener('abort', resolve);
  }
}

export function createExternalManager(options: ExternalManagerOptions): ExternalManager {
  return new ExternalManager(options);
}
import { isolateLegacyTask } from './task-directory.js';
