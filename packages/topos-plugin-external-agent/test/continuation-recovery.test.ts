import { expect, it, vi } from 'vitest';
import { continuationPreparation } from '@/continuation.js';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

async function interruptedSummary() {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const initial = await manager.dispatch(fixture.request, async () => true);
  const instruction = initial.queue[0]!;
  const task = await manager.repository.patch(initial.id, {
    status: 'running',
    current: instruction,
    queue: [],
    providerSessionId: 'old-native',
    observation: {
      version: 4,
      generation: 2,
      instructionId: instruction.id,
      phase: 'summarizing',
      health: 'unknown',
      lastActivityAt: 1,
    },
    continuations: [
      {
        id: 'interrupted-summary',
        at: 1,
        sourceSessionId: 'old-native',
        sourceGeneration: 2,
        completedTurns: 12,
        coveredThroughSeq: 7,
        status: 'summarizing',
        reason: 'periodic',
      },
    ],
  });
  return { fixture, manager, task, instruction };
}

it('恢复中断摘要时只保存降级事实，不再次总结或重放旧业务', async () => {
  const { fixture, manager, task, instruction } = await interruptedSummary();
  const openSession = vi.fn(async () => {
    throw new Error('恢复不得重新读取并总结');
  });
  try {
    const recovered = await continuationPreparation(manager, openSession)(
      task,
      instruction,
      new AbortController().signal,
    );
    expect(recovered.continuations).toHaveLength(1);
    expect(recovered.continuations![0]).toMatchObject({
      id: 'interrupted-summary',
      status: 'fallback',
      reason: 'recovery',
      coveredThroughSeq: 7,
    });
    expect(recovered.providerSessionId).toBeUndefined();
    expect(recovered.observation).toMatchObject({ generation: 3, version: 5, phase: 'rebuilding' });
    expect(recovered.current?.id).toBe(instruction.id);
    expect(fixture.prompts).toHaveLength(0);
    expect(openSession).not.toHaveBeenCalled();
    expect(await manager.repository.get(task.id)).toEqual(recovered);
  } finally {
    await manager.dispose();
  }
});

it.each(['signal', 'task', 'instruction'] as const)(
  '摘要恢复遇到 %s 已变化时不能覆盖当前会话',
  async (kind) => {
    const { manager, task, instruction } = await interruptedSummary();
    const controller = new AbortController();
    if (kind === 'signal') {
      controller.abort();
    } else {
      await manager.repository.patch(
        task.id,
        kind === 'task'
          ? { status: 'cancelled' }
          : { current: { ...instruction, id: 'new-instruction' } },
      );
    }
    const latest = await manager.repository.get(task.id);
    try {
      await expect(
        continuationPreparation(manager, async () => {
          throw new Error('恢复不得重新读取并总结');
        })(task, instruction, controller.signal),
      ).rejects.toThrow();
      expect(await manager.repository.get(task.id)).toEqual(latest);
    } finally {
      await manager.dispose();
    }
  },
);
