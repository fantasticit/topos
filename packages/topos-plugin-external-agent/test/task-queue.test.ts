import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { changeExternalQueue } from '@/task-queue.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

it('宿主退出会取消尚未执行的指令，重启后不会恢复旧队列', async () => {
  const fixture = managerFixture();
  const adapter = {
    async run(turn: ProviderTurn) {
      await new Promise<void>((resolve) => {
        if (turn.signal.aborted) {
          resolve();
        } else {
          turn.signal.addEventListener('abort', () => resolve(), { once: true });
        }
      });
      return { status: 'cancelled' as const };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  fixture.connect(manager.executor);
  const task = await manager.dispatch(fixture.request, async () => true);
  await manager.send(task.id, 'owner', '退出前的旧指令', async () => true);
  await manager.dispose();
  const restarted = createExternalManager({ ...fixture.options, lifecycleId: 'after-exit' });
  await restarted.recover();
  expect((await restarted.repository.get(task.id)).queue).toEqual([]);
  expect(
    (await fixture.work.load())
      .filter((item) => item.assignee.kind === 'extension')
      .map((item) => item.status),
  ).toEqual(['cancelled', 'cancelled']);
});

it('立即执行只中断当前轮，保留并执行目标和其余队列', async () => {
  const fixture = managerFixture();
  const prompts: string[] = [];
  const adapter = {
    async run(turn: ProviderTurn) {
      prompts.push(promptBody(turn.prompt));
      await turn.emit({ kind: 'session', sessionId: 'same' });
      if (prompts.length === 1) {
        await new Promise<void>((resolve) =>
          turn.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
        return { status: 'cancelled' as const };
      }
      return { status: 'completed' as const };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  fixture.connect(manager.executor);
  const first = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(() => prompts.length).toBe(1);
  await manager.send(first.id, 'owner', 'second', async () => true);
  const task = await manager.send(first.id, 'owner', 'third', async () => true);
  await changeExternalQueue(manager, task.id, 'owner', 'promote', { id: task.queue[1]!.id });
  await manager.wait(task.id, 'owner');
  expect(prompts).toEqual(['创建文件', 'third', 'second']);
  expect((await manager.repository.get(task.id)).status).toBe('completed');
  await manager.dispose();
});

it('移除或重排其他条目不释放正在编辑的条目，保存失败保留编辑锁', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const first = await manager.dispatch(fixture.request, async () => true);
  await manager.repository.patch(first.id, { providerSessionId: 'existing' });
  const task = await manager.send(first.id, 'owner', 'other', async () => true);
  const editing = task.queue[0]!.id;
  const other = task.queue[1]!.id;
  vi.spyOn(manager, 'next').mockResolvedValue(undefined);
  await changeExternalQueue(manager, task.id, 'owner', 'edit.start', { id: editing });
  await changeExternalQueue(manager, task.id, 'owner', 'reorder', { ids: [other, editing] });
  expect(manager.editing.get(task.id)).toBe(editing);
  await changeExternalQueue(manager, task.id, 'owner', 'remove', { id: other });
  expect(manager.editing.get(task.id)).toBe(editing);
  const write = vi.spyOn(fixture.docs, 'write').mockRejectedValueOnce(new Error('WRITE_FAILED'));
  await expect(
    changeExternalQueue(manager, task.id, 'owner', 'update', { id: editing, text: 'new' }),
  ).rejects.toThrow();
  expect(manager.editing.get(task.id)).toBe(editing);
  write.mockRestore();
});

it('运行中编辑与重排追加指令，下一轮使用修改后的文本并按序执行', async () => {
  const fixture = managerFixture();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const prompts: string[] = [];
  const adapter = {
    async run(turn: ProviderTurn) {
      prompts.push(promptBody(turn.prompt));
      await turn.emit({ kind: 'session', sessionId: 'same-session' });
      if (prompts.length === 1) {
        await held;
      }
      return { status: 'completed' as const, sessionId: 'same-session' };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  fixture.connect(manager.executor);
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(() => prompts.length).toBe(1);
  await manager.send(task.id, 'owner', 'second', async () => true);
  const queued = await manager.send(task.id, 'owner', 'third', async () => true);
  const second = queued.queue[0]!.id;
  const third = queued.queue[1]!.id;
  expect(
    await changeExternalQueue(manager, task.id, 'owner', 'edit.start', { id: second }),
  ).toEqual({ ok: true });
  await changeExternalQueue(manager, task.id, 'owner', 'update', { id: second, text: 'edited' });
  await changeExternalQueue(manager, task.id, 'owner', 'reorder', { ids: [third, second] });
  finish();
  await manager.wait(task.id, 'owner');
  expect(prompts).toEqual(['创建文件', 'third', 'edited']);
  expect(
    (await fixture.work.load())
      .filter((item) => item.assignee.kind === 'extension')
      .map((item) => item.status),
  ).toEqual(['done', 'done', 'done']);
});

it('授权期间替换执行目录，旧答复不能启动新目录', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await expect(
    manager.dispatch(fixture.request, async ({ task }) => {
      await manager.repository.patch(task.id, { directory: { project: 'other', cwd: 'other' } });
      return true;
    }),
  ).rejects.toThrow();
  expect(fixture.materialized).toEqual([]);
  expect(fixture.prompts).toEqual([]);
});

it('重启将无法管理的当前与排队指令标为中断，后续必须重新授权', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const queued = await manager.dispatch(fixture.request, async () => true);
  const next = createExternalManager({ ...fixture.options, lifecycleId: 'restarted' });
  await next.recover();
  const restored = await next.repository.get(queued.id);
  expect(restored.status).toBe('interrupted');
  expect(restored.queue).toEqual([]);
  expect(next.authorized(restored)).toBe(false);
  expect(fixture.prompts).toEqual([]);
});
