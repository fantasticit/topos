import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

it('任务查询与取消不能跨用户或跨工作区复用同一个会话标识', async () => {
  const fixture = managerFixture();
  const first = createExternalManager({ ...fixture.options, userId: 'first' });
  const other = createExternalManager({ ...fixture.options, userId: 'other' });
  const task = await first.dispatch(fixture.request, async () => true);
  expect(await other.repository.list('owner')).toEqual([]);
  await expect(other.repository.get(task.id, 'owner')).rejects.toThrow();
  expect(await first.repository.list('owner', 'another-workspace')).toEqual([]);
  await expect(first.cancel(task.id, 'owner', 'another-workspace')).rejects.toThrow();
  expect((await first.repository.get(task.id)).status).toBe('queued');
});
