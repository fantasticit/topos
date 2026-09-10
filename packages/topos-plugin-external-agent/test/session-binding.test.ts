import { expect, it, vi } from 'vitest';
import { bindExternalSession } from '@/session-binding.js';
import { managerFixture } from '@test/manager-fixture.js';

it('重复事件中的相同绑定不重复写盘，补充任务绑定只写一次', async () => {
  const { docs } = managerFixture();
  const write = vi.spyOn(docs, 'write');
  const binding = {
    engine: 'external' as const,
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: 'session',
    agent: 'codex',
    project: 'project',
  };
  await bindExternalSession(docs, binding);
  await bindExternalSession(docs, { ...binding });
  expect(write).toHaveBeenCalledTimes(1);
  await bindExternalSession(docs, { ...binding, taskId: 'task' });
  await bindExternalSession(docs, { ...binding, taskId: 'task' });
  expect(write).toHaveBeenCalledTimes(2);
  await expect(bindExternalSession(docs, { ...binding, taskId: 'other' })).rejects.toThrow();
  expect(write).toHaveBeenCalledTimes(2);
});
