import { expect, it } from 'vitest';
import { createExternalMonitor } from '@/monitor.js';
import type { ExternalTask } from '@/task-types.js';

it('同档案不同实例不会合并，旧版本不覆盖新状态，查询限工作区', async () => {
  const changes: string[] = [];
  const monitor = createExternalMonitor(
    'epoch',
    async () => [],
    (workspace) => changes.push(workspace),
  );
  const task = {
    id: 'one',
    workspaceId: 'a',
    ownerSessionId: 'owner',
    profile: { id: 'codex' },
    revision: 2,
    updatedAt: 2,
    status: 'running',
    task: 'TASK',
    queue: [],
    turns: [],
  } as unknown as ExternalTask;
  monitor.record(task);
  monitor.record({ ...task, revision: 1, status: 'failed' });
  monitor.record({ ...task, id: 'two', ownerSessionId: 'other' });
  const snapshot = await monitor.read('a', {});
  expect(snapshot.items).toHaveLength(2);
  expect(snapshot.items[0]?.status).toBe('running');
  expect((await monitor.read('b', {})).items).toEqual([]);
  expect(changes).toEqual(['a', 'a']);
  expect((await monitor.read('a', { epoch: 'epoch', after: snapshot.version })).items).toEqual([]);
});

it('分页后 epoch 变化与版本窗口缺口都重置，不能跳过旧游标之前的实例', async () => {
  const monitor = createExternalMonitor(
    'new',
    async () => [],
    () => {},
  );
  const task = {
    id: 'a',
    workspaceId: 'w',
    ownerSessionId: 's',
    profile: { id: 'codex' },
    task: 'TASK',
    status: 'running',
    queue: [],
    revision: 1,
    updatedAt: 1,
  } as unknown as ExternalTask;
  monitor.record(task);
  monitor.record({ ...task, id: 'b' });
  const first = await monitor.read('w', { limit: 1 });
  expect(first.nextCursor).toBe('a');
  expect(
    (await monitor.read('w', { epoch: 'new', cursor: 'a' })).items.map((item) => item.id),
  ).toEqual(['b']);
  expect(
    (await monitor.read('w', { epoch: 'old', cursor: 'a' })).items.map((item) => item.id),
  ).toEqual(['a', 'b']);
  for (let revision = 2; revision < 260; revision++) {
    monitor.record({ ...task, revision });
  }
  expect(await monitor.read('w', { epoch: 'new', after: first.version })).toMatchObject({
    reset: true,
  });
  await expect(monitor.read('w', { epoch: 'new', after: 1, cursor: 'a' })).rejects.toThrow();
});
it('监控显示当前原始指令和独立目录事实，不复用最早任务标题', async () => {
  const monitor = createExternalMonitor(
    'epoch',
    async () => [],
    () => {},
  );
  monitor.record({
    id: 'task',
    workspaceId: 'w',
    ownerSessionId: 's',
    profile: { id: 'codex' },
    task: 'OLD',
    current: { id: 'now', text: 'EXPANDED', sourceText: 'CURRENT' },
    status: 'running',
    directory: { isolated: true },
    revision: 1,
    updatedAt: 1,
    queue: [],
  } as unknown as ExternalTask);
  expect((await monitor.read('w', {})).items[0]).toMatchObject({
    title: 'CURRENT',
    isolated: true,
  });
});
