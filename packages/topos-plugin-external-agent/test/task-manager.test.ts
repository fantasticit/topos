import { describe, expect, it, vi } from 'vitest';
import { EXTERNAL_AGENT_NAMESPACE } from '@/config.js';
import { createExternalManager } from '@/task-manager.js';
import {
  ExternalWorkExecutionMap,
  externalWorkAssignee,
  externalWorkExecution,
  type ActiveExternalExecution,
} from '@/work-execution.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';
import type { WorkItem } from '@topos/plugin-work';

describe('外部任务授权', () => {
  it('启动认领前已改派时，不推进也不启动旧指令', async () => {
    const fixture = managerFixture();
    const originalWork = fixture.options.work;
    let reassigned = false;
    const manager = createExternalManager({
      ...fixture.options,
      work: async (task) => {
        const store = await originalWork(task);
        return {
          load: () => store.load(),
          async apply(operations) {
            const entering = operations.find(
              (operation) => operation.kind === 'update' && operation.status === 'in_progress',
            );
            if (!reassigned && entering?.kind === 'update') {
              reassigned = true;
              await fixture.work.apply([
                {
                  kind: 'update',
                  id: entering.id,
                  assignee: externalWorkAssignee(task.id, 'replacement'),
                },
              ]);
            }
            return store.apply(operations);
          },
        };
      },
    });
    fixture.connect(manager.executor);

    const task = await manager.dispatch(fixture.request, async () => true);

    const current = (await fixture.work.load()).find((item) => item.assignee.kind === 'extension');
    expect(current?.status).toBe('pending');
    expect(current?.assignee).toEqual(externalWorkAssignee(task.id, 'replacement'));
    expect(fixture.prompts).toEqual([]);
    expect(manager.isExecuting(task.id)).toBe(false);
    await manager.dispose();
  });

  it('启动认领前同身份工作项已重开时，不认领新的 attempt', async () => {
    const fixture = managerFixture();
    const originalWork = fixture.options.work;
    let reopened = false;
    const manager = createExternalManager({
      ...fixture.options,
      work: async (task) => {
        const store = await originalWork(task);
        return {
          load: () => store.load(),
          async apply(operations) {
            const entering = operations.find(
              (operation) => operation.kind === 'update' && operation.status === 'in_progress',
            );
            if (!reopened && entering?.kind === 'update') {
              reopened = true;
              await fixture.work.apply([
                {
                  kind: 'update',
                  id: entering.id,
                  status: 'in_progress',
                  lifecycleId: 'superseded-life',
                },
              ]);
              await fixture.work.apply([{ kind: 'update', id: entering.id, status: 'failed' }]);
              await fixture.work.apply([{ kind: 'reopen', id: entering.id }]);
            }
            return store.apply(operations);
          },
        };
      },
    });
    fixture.connect(manager.executor);

    const task = await manager.dispatch(fixture.request, async () => true);

    const current = (await fixture.work.load()).find((item) => item.assignee.kind === 'extension');
    expect(current).toMatchObject({ status: 'pending', attempt: 1 });
    expect(fixture.prompts).toEqual([]);
    expect(manager.isExecuting(task.id)).toBe(false);
    await manager.dispose();
  });

  it('Work 执行探针覆盖 starting，且只认同 id 同完整信封', async () => {
    const fixture = managerFixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached!: (item: import('@topos/plugin-work').WorkItem) => void;
    const starting = new Promise<import('@topos/plugin-work').WorkItem>((resolve) => {
      reached = resolve;
    });
    const originalWork = fixture.options.work;
    const manager = createExternalManager({
      ...fixture.options,
      work: async (task) => {
        const store = await originalWork(task);
        return {
          load: () => store.load(),
          async apply(operations) {
            const entering = operations.find(
              (operation) => operation.kind === 'update' && operation.status === 'in_progress',
            );
            if (entering?.kind === 'update') {
              const item = (await store.load()).find((one) => one.id === entering.id);
              if (item !== undefined) {
                reached(item);
              }
              await gate;
            }
            return store.apply(operations);
          },
        };
      },
    });
    fixture.connect(manager.executor);
    const dispatched = manager.dispatch(fixture.request, async () => true);
    const item = await starting;

    expect(manager.executor.isRunning?.(item)).toBe(true);
    expect(manager.executor.isRunning?.({ ...item, attempt: 1 })).toBe(false);
    expect(manager.executor.isRunning?.({ ...item, id: 'different-work' })).toBe(false);
    expect(
      manager.executor.isRunning?.({
        ...item,
        assignee:
          item.assignee.kind === 'extension'
            ? { ...item.assignee, params: { ...item.assignee.params, extra: true } }
            : item.assignee,
      }),
    ).toBe(false);
    expect(
      manager.executor.isRunning?.({
        ...item,
        assignee:
          item.assignee.kind === 'extension' ? { ...item.assignee, ref: 'forged' } : item.assignee,
      }),
    ).toBe(false);
    expect(
      manager.executor.isRunning?.({
        ...item,
        assignee: {
          kind: 'extension',
          extKind: 'other',
          params: item.assignee.kind === 'extension' ? item.assignee.params : {},
        },
      }),
    ).toBe(false);
    expect(
      manager.executor.isRunning?.({
        ...item,
        assignee: {
          kind: 'extension',
          extKind: EXTERNAL_AGENT_NAMESPACE,
          params: item.assignee.kind === 'extension' ? { taskId: item.assignee.params.taskId } : {},
        },
      }),
    ).toBe(false);
    expect(
      manager.executor.isRunning?.({
        ...item,
        assignee: {
          kind: 'extension',
          extKind: EXTERNAL_AGENT_NAMESPACE,
          params:
            item.assignee.kind === 'extension'
              ? { ...item.assignee.params, instructionId: '' }
              : {},
        },
      }),
    ).toBe(false);
    expect(() =>
      manager.executor.start({
        ...item,
        assignee: {
          kind: 'extension',
          extKind: 'other',
          params: item.assignee.kind === 'extension' ? item.assignee.params : {},
        },
      }),
    ).toThrow();

    release();
    await dispatched;
    await manager.dispose();
  });

  it('Work 执行探针同时认 active 与 scheduled 的精确指令', async () => {
    const fixture = managerFixture();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const adapter = {
      async run() {
        calls += 1;
        if (calls === 1) {
          await firstGate;
        }
        return { status: 'completed' as const, sessionId: 'provider-session' };
      },
    };
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    });
    fixture.connect(manager.executor);
    const task = await manager.dispatch(fixture.request, async () => true);
    const first = (await fixture.work.load()).find((item) => item.assignee.kind === 'extension');
    if (first === undefined) {
      throw new Error('没有创建外部指令工作项');
    }
    expect(manager.executor.isRunning?.(first)).toBe(true);
    expect(manager.executor.isRunning?.({ ...first, attempt: (first.attempt ?? 0) + 1 })).toBe(
      false,
    );
    const cancel = vi.spyOn(manager, 'cancel');
    await manager.executor.cancel?.(
      {
        ...first,
        assignee:
          first.assignee.kind === 'extension'
            ? { ...first.assignee, ref: 'forged' }
            : first.assignee,
      },
      '伪造取消',
    );
    await manager.executor.cancel?.({ ...first, id: 'different-work' }, '伪造取消');
    await manager.executor.cancel?.(
      { ...first, attempt: (first.attempt ?? 0) + 1 },
      '旧 attempt 取消',
    );
    expect(cancel).not.toHaveBeenCalled();

    await manager.send(task.id, 'owner', '第二条指令', async () => true);
    const instructions = (await fixture.work.load()).filter(
      (item) => item.assignee.kind === 'extension',
    );
    const scheduled = instructions.find((item) => item.id !== first.id);
    if (scheduled === undefined) {
      throw new Error('没有创建排队指令工作项');
    }
    expect(manager.executor.isRunning?.(scheduled)).toBe(true);
    expect(manager.executor.isRunning?.({ ...scheduled, attempt: 1 })).toBe(false);
    expect(
      manager.executor.isRunning?.({
        ...scheduled,
        assignee: first.assignee,
      }),
    ).toBe(false);

    releaseFirst();
    await manager.wait(task.id, 'owner');
    await manager.dispose();
  });

  it('旧 attempt 的取消等待期间同指令新 attempt 启动时，不中止新执行', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    const task = await manager.dispatch(fixture.request, async () => false);
    const instruction = { id: 'instruction', workId: 'work', text: '执行', at: 1 };
    const oldAttempt = {
      id: instruction.workId,
      title: instruction.text,
      status: 'in_progress',
      scope: 'session',
      assignee: externalWorkAssignee(task.id, instruction.id),
      origin: { kind: 'model' },
      lifecycleId: 'life',
      attempt: 1,
    } satisfies WorkItem;
    const newAttempt = { ...oldAttempt, attempt: 2 } satisfies WorkItem;
    const active = (
      manager as unknown as {
        active: ExternalWorkExecutionMap<ActiveExternalExecution>;
      }
    ).active;
    const oldAbort = new AbortController();
    active.set(task.id, externalWorkExecution(oldAttempt), {
      abort: oldAbort,
      done: new Promise(() => undefined),
    });
    let releaseCancelLookup!: () => void;
    const cancelLookupGate = new Promise<void>((resolve) => {
      releaseCancelLookup = resolve;
    });
    let cancelLookupReached!: () => void;
    const cancelLookup = new Promise<void>((resolve) => {
      cancelLookupReached = resolve;
    });
    let first = true;
    vi.spyOn(manager.repository, 'get').mockImplementation(async () => {
      if (first) {
        first = false;
        cancelLookupReached();
        await cancelLookupGate;
      }
      return { ...task, current: instruction };
    });

    const cancelling = manager.executor.cancel?.(oldAttempt, '旧执行取消');
    await cancelLookup;
    const newAbort = new AbortController();
    active.set(task.id, externalWorkExecution(newAttempt), {
      abort: newAbort,
      done: new Promise(() => undefined),
    });
    releaseCancelLookup();
    await cancelling;

    expect(oldAbort.signal.aborted).toBe(false);
    expect(newAbort.signal.aborted).toBe(false);
    expect(manager.executor.isRunning?.(newAttempt)).toBe(true);
    active.delete(task.id);
    await manager.dispose();
  });

  it('同一主会话并行委派两个任务时，各自工作项都能创建与结算', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    try {
      const tasks = await Promise.all(
        ['first', 'second'].map((sessionId) =>
          manager.dispatch({ ...fixture.request, sessionId }, async () => true),
        ),
      );
      const results = await Promise.all(tasks.map((task) => manager.wait(task.id, 'owner')));
      expect(results.map((task) => task.status)).toEqual(['completed', 'completed']);
      expect(
        (await fixture.work.load()).filter((item) => item.assignee.kind === 'extension'),
      ).toHaveLength(2);
    } finally {
      await manager.dispose();
    }
  });
  it('拒绝授权时没有工作树、CLI 或可执行工作项', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    const task = await manager.dispatch(fixture.request, async () => false);
    expect(task.status).toBe('cancelled');
    expect(fixture.materialized).toEqual([]);
    expect(fixture.prompts).toEqual([]);
    expect(await fixture.work.load()).toEqual([]);
    expect(fixture.audit.map((event) => event.outcome)).toContain('denied');
  });
  it('授权后经真实工作项执行器执行，后续指令复用会话并保存结果', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    const task = await manager.dispatch(fixture.request, async () => true);
    await manager.wait(task.id, 'owner');
    await manager.send(task.id, 'owner', '修改同一文件', async () => true);
    await manager.wait(task.id, 'owner');
    expect(fixture.prompts.map((turn) => [promptBody(turn.prompt), turn.sessionId])).toEqual([
      ['创建文件', undefined],
      ['修改同一文件', 'provider-session'],
    ]);
    expect((await manager.repository.get(task.id)).status).toBe('completed');
    expect(
      (await fixture.work.load())
        .filter((item) => item.assignee.kind === 'extension')
        .map((item) => item.status),
    ).toEqual(['done', 'done']);
    expect((await manager.inbox('owner', 'workspace')).length).toBe(2);
  });
  it('停止当前轮次时清空追加队列，重启后不能沿用授权或自动重放', async () => {
    const fixture = managerFixture();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const prompts: string[] = [];
    const adapter = {
      async run(turn: import('@/ports.js').ProviderTurn) {
        prompts.push(promptBody(turn.prompt));
        started();
        await new Promise<void>((resolve) => {
          if (turn.signal.aborted) {
            resolve();
          } else {
            turn.signal.addEventListener('abort', () => resolve(), { once: true });
          }
        });
        return { status: 'cancelled' as const, sessionId: 'existing' };
      },
    };
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    });
    fixture.connect(manager.executor);
    const task = await manager.dispatch(fixture.request, async () => true);
    await ready;
    await manager.send(task.id, 'owner', '不得继续的追加指令', async () => true);
    await manager.cancel(task.id, 'owner');
    await manager.wait(task.id, 'owner');
    expect(prompts).toEqual(['创建文件']);
    expect((await manager.repository.get(task.id)).queue).toEqual([]);
    const restarted = createExternalManager({ ...fixture.options, lifecycleId: 'next-life' });
    await restarted.recover();
    expect(restarted.authorized(await restarted.repository.get(task.id))).toBe(false);
    expect((await restarted.repository.get(task.id)).queue).toEqual([]);
    expect(
      (await fixture.work.load())
        .filter((item) => item.assignee.kind === 'extension')
        .map((item) => item.status),
    ).toEqual(['cancelled', 'cancelled']);
  });
});

it('结果存储故障会结算当前项与追加队列，不继续执行', async () => {
  const fixture = managerFixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const run = vi.fn(async () => {
    await gate;
    return { status: 'completed' as const };
  });
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: { run }, claude: { run }, gemini: { run }, antigravity: { run } },
  });
  fixture.connect(manager.executor);
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(() => run.mock.calls.length).toBe(1);
  await manager.send(task.id, 'owner', 'next-1', async () => true);
  await manager.send(task.id, 'owner', 'next-2', async () => true);
  vi.spyOn(fixture.options.journal, 'result').mockRejectedValueOnce(new Error('BLOB_WRITE_FAILED'));
  release();
  const result = await manager.wait(task.id, 'owner');
  expect(result.status).toBe('failed');
  expect(result.current).toBeUndefined();
  expect(result.queue).toEqual([]);
  expect(
    (await fixture.work.load())
      .filter((item) => item.assignee.kind === 'extension')
      .map((item) => item.status),
  ).toEqual(['failed', 'cancelled', 'cancelled']);
  expect(run).toHaveBeenCalledTimes(1);
  await manager.dispose();
});

it('非Git合入在进入执行锁之前拒绝', async () => {
  const fixture = managerFixture();
  const exclusive = vi.spyOn(fixture.options.workspace, 'exclusive');
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => false);
  await expect(manager.merge(task.id, 'owner', 'fingerprint')).rejects.toThrow();
  expect(exclusive).not.toHaveBeenCalled();
});

it('合入等待不持有任务文档锁，取消能中止等待且不执行Git', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => false);
  await manager.repository.patch(task.id, {
    directory: {
      ...task.directory,
      git: {
        repository: '/repo',
        commonDir: '/repo/.git',
        worktree: '/tree',
        head: 'head',
        taskBranch: 'task',
        targetBranch: 'main',
        relativeProject: '',
        dirtySource: false,
      },
    },
  });
  const locks = vi.spyOn(fixture.docs, 'runExclusive');
  let signal: AbortSignal | undefined;
  vi.spyOn(fixture.options.workspace, 'exclusive').mockImplementation(async (_directory, abort) => {
    signal = abort;
    return new Promise((_resolve, reject) =>
      abort.addEventListener('abort', () => reject(new Error('ABORTED')), { once: true }),
    );
  });
  const git = vi.spyOn(fixture.options.workspace, 'merge');
  const pending = manager.merge(task.id, 'owner', 'fingerprint');
  const rejected = expect(pending).rejects.toThrow();
  await expect.poll(() => signal !== undefined).toBe(true);
  expect(locks).not.toHaveBeenCalled();
  await manager.cancel(task.id, 'owner');
  await rejected;
  expect(signal?.aborted).toBe(true);
  expect(git).not.toHaveBeenCalled();
  await manager.dispose();
});

it('差异审阅等待目录锁期间任务重新运行时，二次校验拒绝读取变化中的工作树', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => false);
  await manager.repository.patch(task.id, {
    directory: {
      ...task.directory,
      git: {
        repository: '/repo',
        commonDir: '/repo/.git',
        worktree: '/tree',
        head: 'head',
        taskBranch: 'task',
        targetBranch: 'main',
        relativeProject: '',
        dirtySource: false,
      },
    },
  });
  let entered!: () => void;
  const insideExclusive = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(fixture.options.workspace, 'exclusive').mockImplementation(
    async (_directory, _signal, action) => {
      entered();
      await gate;
      return action();
    },
  );
  const git = vi.spyOn(fixture.options.workspace, 'diff');

  const pending = manager.diff(task.id, 'owner');
  await insideExclusive;
  await manager.repository.patch(task.id, { status: 'running' });
  release();

  await expect(pending).rejects.toThrow();
  expect(git).not.toHaveBeenCalled();
  await manager.dispose();
});

it.each(['diff', 'merge'] as const)('关闭会等待在途 %s 操作排空', async (operation) => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => false);
  await manager.repository.patch(task.id, {
    directory: {
      ...task.directory,
      git: {
        repository: '/repo',
        commonDir: '/repo/.git',
        worktree: '/tree',
        head: 'head',
        taskBranch: 'task',
        targetBranch: 'main',
        relativeProject: '',
        dirtySource: false,
      },
    },
  });
  let entered!: () => void;
  const inside = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let abort: AbortSignal | undefined;
  vi.spyOn(fixture.options.workspace, 'exclusive').mockImplementation(
    async (_directory, signal, action) => {
      abort = signal;
      entered();
      await gate;
      return action();
    },
  );

  const pending =
    operation === 'diff'
      ? manager.diff(task.id, 'owner')
      : manager.merge(task.id, 'owner', 'review');
  await inside;
  const order: string[] = [];
  void pending.finally(() => order.push('operation-settled')).catch(() => undefined);
  const closing = manager.dispose().then(() => {
    order.push('close-settled');
  });
  expect(abort?.aborted).toBe(true);
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
  const beforeRelease = [...order];
  release();
  await expect(pending).rejects.toThrow();
  await closing;
  expect(beforeRelease).toEqual([]);
  expect(order).toEqual(['operation-settled', 'close-settled']);
});

describe('成员任务的呈现归并键', () => {
  it('派活方给的归并键随任务存下，重读仍在', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);

    const task = await manager.dispatch(
      { ...fixture.request, origin: 'member', member: '开发', correlationKey: 'w-1' },
      async () => true,
    );

    expect((await manager.repository.get(task.id))?.correlationKey).toBe('w-1');
    await manager.dispose();
  });
});
