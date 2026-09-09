import { describe, expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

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
    expect(fixture.prompts.map((turn) => [turn.prompt, turn.sessionId])).toEqual([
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
        prompts.push(turn.prompt);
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
      adapters: { codex: adapter, claude: adapter, gemini: adapter },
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
