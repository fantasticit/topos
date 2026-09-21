import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';
import { failInstruction } from '@/task-lifecycle.js';
import { createTaskObservation } from '@/task-observation.js';

it('实际执行在任务与轮次上持久保存观测，发送字节与真实输入一致', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    const done = await manager.wait(task.id, 'owner');
    expect(done.observation?.phase).toBe('completed');
    expect(done.observation?.sent?.bytes).toBe(Buffer.byteLength(fixture.prompts[0]!.prompt));
    expect(done.turns?.at(-1)?.observation).toEqual(done.observation);
    expect(done.observation?.contextUsed).toBeUndefined();
  } finally {
    await manager.dispose();
  }
});

it('准备输入更新会话代际后，旧握手的尾沿不能覆盖发送量', async () => {
  vi.useFakeTimers();
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const observe = createTaskObservation(manager.repository, 'a');
  try {
    const first = await observe(task, { kind: 'session', sessionId: 'native' });
    await observe(first, {
      kind: 'observation',
      data: { method: 'thread/started', params: { thread: { model: 'model' } } },
    });
    await manager.repository.patch(task.id, {
      observation: {
        ...first.observation!,
        version: first.observation!.version + 1,
        generation: 1,
        phase: 'starting',
        sent: { characters: 100, bytes: 300 },
      },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await manager.repository.get(task.id)).observation).toMatchObject({
      generation: 1,
      phase: 'starting',
      sent: { bytes: 300 },
    });
  } finally {
    await observe.dispose();
    vi.useRealTimers();
    await manager.dispose();
  }
});

it('同阶段最后一次用量在节流窗口结束后保存，无需等待下一条事件', async () => {
  vi.useFakeTimers();
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const observe = createTaskObservation(manager.repository, 'a');
  try {
    const running = await observe(task, { kind: 'text', text: 'working' });
    await observe(running, {
      kind: 'observation',
      data: {
        method: 'thread/tokenUsage/updated',
        params: { tokenUsage: { last: { inputTokens: 200 } } },
      },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await manager.repository.get(task.id)).observation?.latestInput?.value).toBe(200);
  } finally {
    vi.useRealTimers();
    await manager.dispose();
  }
});

it('执行器之外失败结算也关闭观测状态，不留下已失败但仍连接的实例', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  await manager.repository.patch(task.id, {
    observation: {
      version: 1,
      generation: 0,
      instructionId: 'a',
      phase: 'tool',
      health: 'connected',
      lastActivityAt: 1,
    },
  });
  await failInstruction(manager.repository, fixture.options, task.id, new Error('STORAGE_FAILED'));
  const failed = await manager.repository.get(task.id);
  expect(failed.observation).toMatchObject({ phase: 'failed', health: 'disconnected' });
  await manager.dispose();
});

it('下一轮启动失败不能把上一轮已完成的观测改成失败', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    const first = await manager.wait(task.id, 'owner');
    vi.spyOn(fixture.options.workspace, 'materialize').mockRejectedValueOnce(
      new Error('MISSING_DIRECTORY'),
    );
    await manager.send(task.id, 'owner', '第二轮', async () => true);
    const second = await manager.wait(task.id, 'owner');
    expect(second.status).toBe('failed');
    expect(second.turns?.[0]?.observation).toEqual(first.turns?.[0]?.observation);
    expect(second.observation?.instructionId).not.toBe(first.observation?.instructionId);
    expect(second.observation?.phase).toBe('failed');
  } finally {
    await manager.dispose();
  }
});
