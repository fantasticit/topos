import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { failInstruction } from '@/task-lifecycle.js';
import { managerFixture } from '@test/manager-fixture.js';

it.each(['index', 'work'] as const)(
  '失败结算遇到%s写入异常后，重启幂等补完子项且不重放执行',
  async (stage) => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    const initial = await manager.dispatch(fixture.request, async () => true);
    const task = await manager.send(initial.id, 'owner', 'queued', async () => true);
    await manager.repository.patch(task.id, {
      current: task.queue[0]!,
      queue: task.queue.slice(1),
      status: 'running',
    });
    const failure =
      stage === 'index'
        ? vi.spyOn(fixture.docs, 'write').mockRejectedValueOnce(new Error('INDEX_WRITE_FAILED'))
        : vi.spyOn(fixture.work, 'apply').mockRejectedValueOnce(new Error('WORK_WRITE_FAILED'));
    await expect(
      failInstruction(manager.repository, fixture.options, task.id, new Error('EXECUTION_FAILED')),
    ).rejects.toThrow();
    failure.mockRestore();
    const recovered = createExternalManager({
      ...fixture.options,
      lifecycleId: 'next',
      repairWork: async () => fixture.work,
    });
    await recovered.recover();
    await recovered.recover();
    const final = await recovered.repository.get(task.id);
    expect(final.settlements).toEqual([]);
    expect(final.queue).toEqual([]);
    expect(final.current).toBeUndefined();
    expect(
      (await fixture.work.load())
        .filter((item) => item.assignee.kind === 'extension')
        .map((item) => item.status),
    ).toEqual(['failed', 'cancelled']);
    expect(fixture.prompts).toEqual([]);
  },
);
