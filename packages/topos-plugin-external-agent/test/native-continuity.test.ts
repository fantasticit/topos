import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { prepareInstruction, acknowledgeInput } from '@/task-input.js';
import { invalidateNativeContinuity } from '@/native-continuity.js';
import { managerFixture } from '@test/manager-fixture.js';

it.each([true, false])('压缩使摘要接收状态失效，旧 ACK 不恢复它（先确认=%s）', async (ackFirst) => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const initial = await manager.dispatch(fixture.request, async () => true);
  const instruction = initial.queue[0]!;
  const task = await manager.repository.patch(initial.id, {
    status: 'running',
    current: instruction,
    providerSessionId: 'native',
    continuations: [
      {
        id: 'summary',
        at: 1,
        sourceSessionId: 'old',
        sourceGeneration: 0,
        completedTurns: 12,
        coveredThroughSeq: 0,
        status: 'fallback',
        reason: 'periodic',
      },
    ],
  });
  try {
    const prepared = await prepareInstruction(manager, task, instruction, 'fresh');
    const before = ackFirst
      ? await acknowledgeInput(manager, prepared.task, instruction.id)
      : prepared.task;
    const compacted = await invalidateNativeContinuity(manager.repository, before, {
      kind: 'observation',
      data: { method: 'thread/compacted' },
    });
    const after = await acknowledgeInput(manager, compacted, instruction.id);
    expect(after.summaryDelivery).toBeUndefined();
    expect(after.contextDelivery?.invalidated).toBe(true);
    const nextInstruction = { ...instruction, id: 'next' };
    const nextTask = await manager.repository.patch(task.id, { current: nextInstruction });
    const next = await prepareInstruction(manager, nextTask, nextInstruction, 'resumed');
    expect(next.task.turns?.at(-1)?.summaryId).toBe('summary');
    if (ackFirst) {
      const delivered = await acknowledgeInput(manager, next.task, 'next');
      expect(delivered.summaryDelivery?.generation).toBe(compacted.observation?.generation);
    } else {
      const again = await invalidateNativeContinuity(manager.repository, next.task, {
        kind: 'observation',
        data: { method: 'thread/compacted' },
      });
      const oldAck = await acknowledgeInput(manager, again, 'next');
      expect(oldAck.summaryDelivery).toBeUndefined();
      expect(oldAck.contextDelivery?.invalidated).toBe(true);
    }
  } finally {
    await manager.dispose();
  }
});
