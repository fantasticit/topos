import { describe, expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

describe('外部任务授权', () => {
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
