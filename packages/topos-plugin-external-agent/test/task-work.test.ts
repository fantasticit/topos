import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { EXTERNAL_CONTAINER_ID, settleInstruction } from '@/task-work.js';
import { managerFixture } from '@test/manager-fixture.js';
import type { ProviderAdapter } from '@/ports.js';

it.each([false, true])('并发失败与取消同一子项保持幂等（不同包装：%s）', async (wrapped) => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const instruction = task.queue[0]!;
  const second = wrapped ? { ...fixture.work } : fixture.work;
  await expect(
    Promise.all([
      settleInstruction(fixture.work, instruction, 'failed'),
      settleInstruction(second, instruction, 'cancelled'),
    ]),
  ).resolves.toEqual([undefined, undefined]);
  expect((await fixture.work.load()).every((item) => item.status === 'failed')).toBe(true);
  await manager.dispose();
});

it('恢复只修复已结束任务遗留的待办父项，不再次执行', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  const task = await manager.dispatch(fixture.request, async () => true);
  await manager.wait(task.id, 'owner');
  const parent = `${EXTERNAL_CONTAINER_ID}-${task.id}`;
  await fixture.work.apply([{ kind: 'reopen', id: parent }]);
  const recovered = createExternalManager({ ...fixture.options, lifecycleId: 'next-life' });
  await recovered.recover();
  expect((await fixture.work.load()).find((item) => item.id === parent)?.status).toBe('done');
  expect(fixture.prompts).toHaveLength(1);
  await manager.dispose();
  await recovered.dispose();
});

it.each(['completed', 'failed', 'cancelled'] as const)(
  '已确认接收的外部轮次 %s 后父项一并结算，后续指令可重开同一任务',
  async (status) => {
    const fixture = managerFixture();
    let turn = 0;
    const adapter: ProviderAdapter = {
      async run({ emit }) {
        await emit({ kind: 'text', text: '已接收任务，正在执行。' });
        return { status: turn++ === 0 ? status : ('completed' as const) };
      },
    };
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    });
    fixture.connect(manager.executor);
    try {
      const task = await manager.dispatch(fixture.request, async () => true);
      const settled = await manager.wait(task.id, 'owner');
      expect(settled.turns?.[0]?.delivery?.status).toBe(
        status === 'completed' ? 'completed' : 'accepted',
      );
      const parentId = `${EXTERNAL_CONTAINER_ID}-${task.id}`;
      expect((await fixture.work.load()).find((item) => item.id === parentId)?.status).toBe(
        status === 'completed' ? 'done' : status,
      );
      await manager.send(task.id, 'owner', '继续本次任务', async () => true);
      expect((await manager.wait(task.id, 'owner')).status).toBe('completed');
      expect((await fixture.work.load()).find((item) => item.id === parentId)?.status).toBe('done');
    } finally {
      await manager.dispose();
    }
  },
);
