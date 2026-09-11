import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { createDirectSubmitter } from '@/direct.js';
import { bindExternalSession } from '@/session-binding.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

it('连续提交只创建一个任务，并按接收顺序恢复同一外部会话', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
  const tasks = await Promise.all(
    ['第一条', '第二条'].map((text) => submit('external', 'workspace', text, async () => true)),
  );
  const completed = await manager.wait(tasks[0]!.id, 'external');
  expect(completed.status).toBe('completed');
  expect(tasks[0]!.id).toBe(tasks[1]!.id);
  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual(['第一条', '第二条']);
});
