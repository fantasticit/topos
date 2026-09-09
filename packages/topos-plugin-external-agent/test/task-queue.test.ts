import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { changeExternalQueue } from '@/task-queue.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';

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
    adapters: { codex: adapter, claude: adapter, gemini: adapter },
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

it('运行中编辑与重排追加指令，下一轮使用修改后的文本并按序执行', async () => {
  const fixture = managerFixture();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const prompts: string[] = [];
  const adapter = {
    async run(turn: ProviderTurn) {
      prompts.push(turn.prompt);
      await turn.emit({ kind: 'session', sessionId: 'same-session' });
      if (prompts.length === 1) {
        await held;
      }
      return { status: 'completed' as const, sessionId: 'same-session' };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter },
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
