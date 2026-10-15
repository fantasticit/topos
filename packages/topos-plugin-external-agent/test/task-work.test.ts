import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { EXTERNAL_CONTAINER_ID, settleContainer, settleInstruction } from '@/task-work.js';
import { externalWorkAssignee } from '@/work-execution.js';
import { managerFixture } from '@test/manager-fixture.js';
import type { WorkOperation, WorkStore } from '@topos/plugin-work';
import type { ProviderAdapter } from '@/ports.js';

it.each([false, true])('并发失败与取消同一子项保持幂等（不同包装：%s）', async (wrapped) => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const instruction = task.queue[0]!;
  const second = wrapped ? { ...fixture.work } : fixture.work;
  await expect(
    Promise.all([
      settleInstruction(fixture.work, task, instruction, 'failed'),
      settleInstruction(second, task, instruction, 'cancelled'),
    ]),
  ).resolves.toEqual([undefined, undefined]);
  expect((await fixture.work.load()).every((item) => item.status === 'failed')).toBe(true);
  await manager.dispose();
});

it('外部指令迟到结算前已改派时，原子条件写保留新负责人', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const instruction = task.queue[0]!;
  let reassigned = false;
  const racing = {
    async load() {
      const snapshot = await fixture.work.load();
      if (!reassigned) {
        reassigned = true;
        await fixture.work.apply([
          {
            kind: 'update' as const,
            id: instruction.workId,
            assignee: externalWorkAssignee(task.id, 'replacement'),
          },
        ]);
      }
      return snapshot;
    },
    apply: (operations: Parameters<typeof fixture.work.apply>[0]) => fixture.work.apply(operations),
  };

  await settleInstruction(racing, task, instruction, 'completed');

  const current = (await fixture.work.load()).find((item) => item.id === instruction.workId);
  expect(current?.status).toBe('in_progress');
  expect(current?.assignee).toEqual(externalWorkAssignee(task.id, 'replacement'));
  await manager.dispose();
});

it('同 lifecycle 与 assignee 重开后，旧外部执行结算不覆盖新 attempt', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const instruction = task.queue[0]!;
  const original = (await fixture.work.load()).find((item) => item.id === instruction.workId);
  if (original === undefined) {
    throw new Error('没有找到已启动的外部指令工作项');
  }
  await fixture.work.apply([{ kind: 'update', id: original.id, status: 'failed' }]);
  await fixture.work.apply([{ kind: 'reopen', id: original.id }]);
  await fixture.work.apply([
    {
      kind: 'update',
      id: original.id,
      status: 'in_progress',
      lifecycleId: original.lifecycleId,
    },
  ]);

  await settleInstruction(fixture.work, task, instruction, 'completed', undefined, original);

  expect((await fixture.work.load()).find((item) => item.id === original.id)).toMatchObject({
    status: 'in_progress',
    attempt: (original.attempt ?? 0) + 1,
  });
  await manager.dispose();
});

it.each([
  {
    name: '状态',
    operation: {
      kind: 'update',
      id: 'parent-race',
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'request-1' },
    } satisfies WorkOperation,
    expected: { status: 'blocked', blockReason: { kind: 'awaiting-user' } },
  },
  {
    name: '完整指派',
    operation: {
      kind: 'update',
      id: 'parent-race',
      assignee: { kind: 'user' },
    } satisfies WorkOperation,
    expected: { status: 'pending', assignee: { kind: 'user' } },
  },
])('外部父项扫描后$name变化时，迟到关闭保留新前态', async ({ operation, expected }) => {
  const fixture = managerFixture();
  await fixture.work.apply([
    {
      kind: 'create',
      item: {
        id: 'parent-race',
        title: '外部父项',
        status: 'pending',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
      },
    },
  ]);
  let interleaved = false;
  const racing: WorkStore = {
    async load() {
      const snapshot = await fixture.work.load();
      if (!interleaved) {
        interleaved = true;
        expect((await fixture.work.apply([operation])).ok).toBe(true);
      }
      return snapshot;
    },
    apply: (operations) => fixture.work.apply(operations),
  };

  await settleContainer(racing, 'parent-race', 'completed');

  expect((await fixture.work.load()).find((item) => item.id === 'parent-race')).toMatchObject(
    expected,
  );
});

it('外部父项扫描后同身份重开时，迟到关闭保留新 attempt', async () => {
  const fixture = managerFixture();
  await fixture.work.apply([
    {
      kind: 'create',
      item: {
        id: 'parent-attempt-race',
        title: '外部父项',
        status: 'in_progress',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
        lifecycleId: 'life-1',
      },
    },
  ]);
  let interleaved = false;
  const racing: WorkStore = {
    async load() {
      const snapshot = await fixture.work.load();
      if (!interleaved) {
        interleaved = true;
        await fixture.work.apply([{ kind: 'update', id: 'parent-attempt-race', status: 'failed' }]);
        await fixture.work.apply([{ kind: 'reopen', id: 'parent-attempt-race' }]);
        await fixture.work.apply([
          {
            kind: 'update',
            id: 'parent-attempt-race',
            status: 'in_progress',
            lifecycleId: 'life-1',
          },
        ]);
      }
      return snapshot;
    },
    apply: (operations) => fixture.work.apply(operations),
  };

  await settleContainer(racing, 'parent-attempt-race', 'completed');

  expect(
    (await fixture.work.load()).find((item) => item.id === 'parent-attempt-race'),
  ).toMatchObject({ status: 'in_progress', attempt: 2 });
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
