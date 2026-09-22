import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { recoverHandoffs } from '@/handoff-recovery.js';
import { managerFixture } from '@test/manager-fixture.js';
import { conversationMessaging } from '@/conversation-messaging.js';
import { handoffController } from '@/handoff-control.js';

it('重启将已开始派发标为不确定，未派发的交接暂停但保留', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const base = {
    instructionId: 'turn',
    rootId: 'root',
    depth: 1,
    targets: ['claude'],
    text: 'TASK',
    expected: '',
    parallel: false,
    fingerprint: 'fingerprint',
  };
  await manager.repository.patch(task.id, {
    handoffs: [
      { ...base, id: 'one', status: 'pending' },
      { ...base, id: 'two', status: 'dispatching' },
    ],
  });
  await recoverHandoffs(manager.repository, 'new-life', () => false);
  const recovered = await manager.repository.get(task.id);
  expect(recovered.handoffsPaused).toBe(true);
  expect(recovered.handoffs?.map((entry) => entry.status)).toEqual(['pending', 'uncertain']);
  expect(fixture.prompts).toHaveLength(0);
  await manager.dispose();
});

it('任务因另一条排队指令中断后，用户仍可恢复已完成源轮的交接', async () => {
  const fixture = managerFixture();
  const old = createExternalManager(fixture.options);
  const initial = await old.dispatch(
    { ...fixture.request, delivery: 'conversation' },
    async () => true,
  );
  await old.repository.patch(initial.id, {
    status: 'queued',
    turns: [
      {
        id: 'completed-source',
        text: 'SOURCE',
        at: 1,
        input: { locator: 'input', bytes: 5 },
        status: 'completed',
      },
    ],
    handoffs: [
      {
        id: 'handoff',
        instructionId: 'completed-source',
        rootId: 'root',
        depth: 1,
        targets: ['claude'],
        text: 'HANDOFF',
        expected: '',
        parallel: false,
        fingerprint: 'fingerprint',
        status: 'pending',
      },
    ],
  });
  const manager = createExternalManager({ ...fixture.options, lifecycleId: 'new-life' });
  fixture.connect(manager.executor);
  const messaging = conversationMessaging(manager, {
    async factory() {
      throw new Error('目标用例不调用桥接');
    },
    async openSession() {
      throw new Error('目标用例不读公开会话');
    },
    async authorize() {
      return true;
    },
  });
  try {
    await manager.recover();
    const interrupted = await manager.repository.get(initial.id);
    expect(interrupted.status).toBe('interrupted');
    expect(interrupted.queue).toEqual([]);
    await handoffController(manager, () => messaging)(initial.id, 'owner', 'workspace', false);
    const restored = await manager.repository.get(initial.id);
    expect(restored.handoffs?.[0]?.status).toBe('dispatched');
    const target = restored.handoffs![0]!.taskIds![0]!;
    expect((await manager.wait(target, 'owner')).status).toBe('completed');
    expect(fixture.prompts).toHaveLength(1);
    expect(fixture.prompts[0]!.profile.id).toBe('claude');
  } finally {
    await manager.dispose();
    await old.dispose();
  }
});

it('新目标拒绝授权时交接明确失败，不把取消的任务报成派发成功', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const initial = await manager.dispatch(
    { ...fixture.request, delivery: 'conversation' },
    async () => true,
  );
  const task = await manager.repository.patch(initial.id, {
    status: 'completed',
    queue: [],
    turns: [
      {
        id: 'turn',
        text: 'SOURCE',
        at: 1,
        input: { locator: 'input', bytes: 5 },
        status: 'completed',
      },
    ],
    handoffs: [
      {
        id: 'handoff',
        instructionId: 'turn',
        rootId: 'root',
        depth: 1,
        targets: ['claude'],
        text: 'TASK',
        expected: '',
        parallel: false,
        fingerprint: 'fingerprint',
        status: 'pending',
      },
    ],
  });
  const messaging = conversationMessaging(manager, {
    async factory() {
      throw new Error('不启动桥接');
    },
    async openSession() {
      throw new Error('不读会话');
    },
    async authorize() {
      return false;
    },
  });
  await messaging.drain(task, { id: 'turn' });
  expect((await manager.repository.get(task.id)).handoffs?.[0]?.status).toBe('failed');
  expect((await manager.repository.list('owner')).find((one) => one.id !== task.id)?.status).toBe(
    'cancelled',
  );
  await manager.dispose();
});
