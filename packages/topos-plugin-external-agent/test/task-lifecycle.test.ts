import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { failInstruction, settlePending } from '@/task-lifecycle.js';
import { managerFixture } from '@test/manager-fixture.js';
import { executeInstruction } from '@/task-execution.js';
import { externalWorkAssignee } from '@/work-execution.js';

it.each(['index', 'work'] as const)(
  '失败结算遇到%s写入异常后，重启幂等补完子项且不重放执行',
  async (stage) => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    const initial = await manager.dispatch(fixture.request, async () => true);
    const task = await manager.send(initial.id, 'owner', 'queued', async () => true);
    await manager.repository.patch(task.id, {
      current: task.queue[0]!,
      queue: task.queue.slice(1),
      status: 'running',
    });
    const failure =
      stage === 'index'
        ? vi.spyOn(fixture.docs, 'write').mockRejectedValueOnce(new Error('INDEX_WRITE_FAILED'))
        : vi.spyOn(fixture.work, 'apply').mockRejectedValueOnce(new Error('WORK_WRITE_FAILED'));
    await expect(
      failInstruction(manager.repository, fixture.options, task.id, new Error('EXECUTION_FAILED')),
    ).rejects.toThrow();
    failure.mockRestore();
    const recovered = createExternalManager({
      ...fixture.options,
      lifecycleId: 'next',
      repairWork: async () => fixture.work,
    });
    await recovered.recover();
    await recovered.recover();
    const final = await recovered.repository.get(task.id);
    expect(final.settlements).toEqual([]);
    expect(final.queue).toEqual([]);
    expect(final.current).toBeUndefined();
    expect(
      (await fixture.work.load())
        .filter((item) => item.assignee.kind === 'extension')
        .map((item) => item.status),
    ).toEqual(['failed', 'cancelled']);
    expect(fixture.prompts).toEqual([]);
  },
);

it('失败结算恢复使用持久化的原 attempt，不覆盖同身份重开的新执行', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const instruction = task.queue[0]!;
  const attempt = (await fixture.work.load()).find((item) => item.id === instruction.workId);
  if (attempt === undefined) {
    throw new Error('没有找到外部指令的原执行工作项');
  }
  await manager.repository.patch(task.id, {
    current: instruction,
    workAttempt: attempt,
    queue: [],
    status: 'running',
  });
  const failedWrite = vi
    .spyOn(fixture.work, 'apply')
    .mockRejectedValueOnce(new Error('WORK_WRITE_FAILED'));
  await expect(
    failInstruction(
      manager.repository,
      fixture.options,
      task.id,
      new Error('EXECUTION_FAILED'),
      attempt,
    ),
  ).rejects.toThrow('WORK_WRITE_FAILED');
  failedWrite.mockRestore();
  expect((await manager.repository.get(task.id)).settlements?.[0]?.attempt).toEqual(attempt);
  await fixture.work.apply([{ kind: 'update', id: attempt.id, status: 'failed' }]);
  await fixture.work.apply([{ kind: 'reopen', id: attempt.id }]);
  await fixture.work.apply([
    {
      kind: 'update',
      id: attempt.id,
      status: 'in_progress',
      lifecycleId: attempt.lifecycleId,
    },
  ]);

  const recovered = createExternalManager({
    ...fixture.options,
    lifecycleId: 'next',
    repairWork: async () => fixture.work,
  });
  await recovered.recover();

  expect((await fixture.work.load()).find((item) => item.id === attempt.id)).toMatchObject({
    status: 'in_progress',
    attempt: (attempt.attempt ?? 0) + 1,
  });
  expect((await recovered.repository.get(task.id)).settlements).toEqual([]);
  await manager.dispose();
  await recovered.dispose();
});

it('从未启动 queued 的缺席 attempt 也被持久化，迟到取消不覆盖新世代', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => false);
  const instruction = {
    id: 'queued-instruction',
    workId: 'queued-work',
    text: '排队指令',
    at: 1,
  };
  await fixture.work.apply([
    {
      kind: 'create',
      item: {
        id: instruction.workId,
        title: instruction.text,
        status: 'pending',
        scope: 'session',
        assignee: externalWorkAssignee(task.id, instruction.id),
        origin: { kind: 'model' },
      },
    },
  ]);
  const queuedAttempt = (await fixture.work.load()).find((item) => item.id === instruction.workId);
  if (queuedAttempt === undefined) {
    throw new Error('没有找到 queued 工作项');
  }
  const withSettlement = await manager.repository.patch(task.id, {
    settlements: [{ instruction, status: 'cancelled', attempt: queuedAttempt }],
  });
  await fixture.work.apply([
    {
      kind: 'update',
      id: instruction.workId,
      status: 'in_progress',
      lifecycleId: 'new-life',
    },
  ]);
  await fixture.work.apply([{ kind: 'update', id: instruction.workId, status: 'failed' }]);
  await fixture.work.apply([{ kind: 'reopen', id: instruction.workId }]);

  await settlePending(manager.repository, withSettlement, fixture.work);

  expect((await fixture.work.load()).find((item) => item.id === instruction.workId)).toMatchObject({
    status: 'pending',
    attempt: 1,
  });
  expect((await manager.repository.get(task.id)).settlements).toEqual([]);
  await manager.dispose();
});

it.each([true, false])('启动前取消或授权失效会结算整个队列（aborted=%s）', async (aborted) => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const first = await manager.dispatch(fixture.request, async () => true);
  const queued = await manager.send(first.id, 'owner', 'queued', async () => true);
  const abort = new AbortController();
  if (aborted) {
    abort.abort();
  }
  await executeInstruction(
    {
      options: fixture.options,
      repository: manager.repository,
      authorized: () => aborted,
      next: () => Promise.resolve(),
    },
    first.id,
    first.queue[0]!.id,
    abort.signal,
  );
  expect((await manager.repository.get(first.id)).queue).toEqual([]);
  expect(
    (await fixture.work.load())
      .filter((item) => queued.queue.some((entry) => entry.workId === item.id))
      .map((item) => item.status),
  ).toEqual(['cancelled', 'cancelled']);
  expect(fixture.prompts).toEqual([]);
});

it('恢复时工作项存储暂不可用，重试仍能结算撤下的全部指令', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const first = await manager.dispatch(fixture.request, async () => true);
  await manager.send(first.id, 'owner', 'queued', async () => true);
  const work = vi
    .fn()
    .mockRejectedValueOnce(new Error('TEMPORARY_WORK_FAILURE'))
    .mockResolvedValue(fixture.work);
  const next = createExternalManager({ ...fixture.options, lifecycleId: 'next', repairWork: work });
  const failed = await next.recover().catch((error: unknown) => error);
  expect(failed).toBeInstanceOf(AggregateError);
  expect((failed as AggregateError).errors).toEqual([
    expect.objectContaining({ message: 'TEMPORARY_WORK_FAILURE' }),
  ]);
  expect((await next.repository.get(first.id)).settlements).toHaveLength(2);
  await next.recover();
  expect((await fixture.work.load()).every((item) => item.status === 'cancelled')).toBe(true);
  expect((await next.repository.get(first.id)).settlements).toEqual([]);
  expect(fixture.prompts).toEqual([]);
});

it.each(['mutate', 'work', 'audit'] as const)(
  '批量中断的首项在 %s 阶段失败，后续任务仍持久化终态并聚合报告',
  async (stage) => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    const survivor = await manager.dispatch(
      { ...fixture.request, sessionId: 'survivor' },
      async () => true,
    );
    const failing = await manager.dispatch(
      { ...fixture.request, sessionId: 'failing' },
      async () => true,
    );
    await manager.repository.patch(failing.id, { createdAt: survivor.createdAt + 1 });
    if (stage === 'mutate') {
      vi.spyOn(manager.repository, 'mutate').mockRejectedValueOnce(new Error('MUTATE_FAILED'));
    } else if (stage === 'work') {
      vi.spyOn(fixture.options, 'work')
        .mockRejectedValueOnce(new Error('WORK_FAILED'))
        .mockResolvedValue(fixture.work);
    } else {
      vi.spyOn(fixture.options, 'audit')
        .mockRejectedValueOnce(new Error('AUDIT_FAILED'))
        .mockResolvedValue(undefined);
    }

    await expect(manager.dispose()).rejects.toBeInstanceOf(AggregateError);
    expect((await manager.repository.get(survivor.id)).status).toBe('interrupted');
  },
);

it('Provider主动中断也撤下并结算追加指令，不留下取消任务的死队列', async () => {
  const fixture = managerFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const run = vi.fn(async () => {
    await held;
    return { status: 'cancelled' as const };
  });
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: { run }, claude: { run }, gemini: { run }, antigravity: { run } },
  });
  fixture.connect(manager.executor);
  const first = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(() => run.mock.calls.length).toBe(1);
  await manager.send(first.id, 'owner', 'queued', async () => true);
  release();
  const final = await manager.wait(first.id, 'owner');
  expect(final.status).toBe('cancelled');
  expect(final.queue).toEqual([]);
  expect((await fixture.work.load()).every((item) => item.status === 'cancelled')).toBe(true);
  expect(run).toHaveBeenCalledOnce();
  await manager.dispose();
});

it('Provider主动取消不依赖执行注册表的取消回调来清理队列', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const first = await manager.dispatch(fixture.request, async () => true);
  await manager.send(first.id, 'owner', 'queued', async () => true);
  const adapter = { run: async () => ({ status: 'cancelled' as const }) };
  await executeInstruction(
    {
      options: {
        ...fixture.options,
        adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
      },
      repository: manager.repository,
      authorized: () => true,
      next: async () => undefined,
    },
    first.id,
    first.queue[0]!.id,
    new AbortController().signal,
  );
  const result = await manager.repository.get(first.id);
  expect(result.status).toBe('cancelled');
  expect(result.queue).toEqual([]);
  expect((await fixture.work.load()).every((item) => item.status === 'cancelled')).toBe(true);
});
