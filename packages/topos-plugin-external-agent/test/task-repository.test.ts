import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { TaskRepository } from '@/task-repository.js';
import { managerFixture } from '@test/manager-fixture.js';
import { bindExternalSession } from '@/session-binding.js';

it('索引丢失且旧任务未结束时，用恢复账本结算，不调用实时发布存储', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => true);
  const key = (await fixture.docs.list()).find((item) => item.endsWith(`/tasks/${task.id}.json`))!;
  await fixture.docs.delete(key);
  const work = vi.fn(async () => {
    throw new Error('LIVE_WORK_CALLED');
  });
  const repairWork = vi.fn(async () => fixture.work);
  const recovered = createExternalManager({
    ...fixture.options,
    lifecycleId: 'recovered',
    work,
    repairWork,
  });
  await recovered.recover();
  expect((await recovered.repository.get(task.id)).status).toBe('interrupted');
  expect(work).not.toHaveBeenCalled();
  expect(repairWork).toHaveBeenCalled();
  expect((await fixture.work.load()).every((item) => item.status === 'cancelled')).toBe(true);
  expect(fixture.prompts).toEqual([]);
  await recovered.dispose();
  await manager.dispose();
});

it('孤立和无效绑定不影响健康任务查询，缺索引但有日志的任务仍能恢复', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const own = await manager.dispatch(fixture.request, async () => false);
  await fixture.docs.write('topos.external-agent/users/k-local/tasks/null-task.json', 'null');
  for (const [sessionId, taskId] of [
    ['missing', 'deleted-task'],
    ['invalid', '../bad'],
  ]) {
    await bindExternalSession(fixture.docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: sessionId!,
      taskId: taskId!,
      agent: 'codex',
      project: '/project',
    });
  }
  const keys = await fixture.docs.list();
  const ownKey = keys.find((key) => key.endsWith(`/tasks/${own.id}.json`))!;
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: own.sessionId,
    taskId: own.id,
    agent: 'codex',
    project: own.directory.project,
  });
  await fixture.docs.delete(ownKey);
  expect((await manager.repository.list()).map((task) => task.id)).toEqual([own.id]);
  expect(await fixture.docs.exists(ownKey)).toBe(true);
});

it('限定工作区和会话时不恢复无关任务的事件流', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const own = await manager.dispatch(fixture.request, async () => false);
  await manager.dispatch(
    { ...fixture.request, sessionId: 'other', ownerSessionId: 'other', workspaceId: 'elsewhere' },
    async () => false,
  );
  const snapshot = vi.spyOn(fixture.options.journal, 'snapshot');
  expect((await manager.repository.list('owner', 'workspace')).map((task) => task.id)).toEqual([
    own.id,
  ]);
  expect(snapshot.mock.calls.map(([id]) => id)).toEqual([own.id]);
});

it('作用域写入在取得任务锁后重新校验 owner 与工作区', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const owned = await manager.dispatch(fixture.request, async () => false);
  let current = owned;
  const update = vi.fn(async (task: typeof owned) => task);
  const repository = new TaskRepository({
    ...fixture.options,
    docs: {
      ...fixture.docs,
      async read() {
        return null;
      },
      async runExclusive<T>(_key: string, action: () => Promise<T>) {
        current = { ...current, ownerSessionId: 'replacement-owner' };
        return action();
      },
    },
    journal: {
      ...fixture.options.journal,
      async snapshot() {
        return current;
      },
    },
  });

  await expect(repository.mutateOwned(owned.id, 'owner', 'workspace', update)).rejects.toThrow(
    '不属于当前用户、工作区或会话',
  );
  expect(update).not.toHaveBeenCalled();
  await manager.dispose();
});
