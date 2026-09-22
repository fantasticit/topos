import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { taskAtInstruction } from '@/task-directory.js';
import { managerFixture } from '@test/manager-fixture.js';

it('旧任务空闲续作迁移到独立目录，重新授权且不恢复旧原生会话', async () => {
  const fixture = managerFixture();
  const isolate = vi.fn(async (_id, directory) => ({
    ...directory,
    cwd: '/task-output',
    isolated: true,
  }));
  const authorize = vi.fn(async () => true);
  const manager = createExternalManager({
    ...fixture.options,
    workspace: { ...fixture.options.workspace, isolate },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, authorize);
    const first = await manager.wait(task.id, 'owner');
    expect(first.providerSessionId).toBe('provider-session');
    await manager.send(task.id, 'owner', '继续', authorize);
    const done = await manager.wait(task.id, 'owner');
    expect(done.directory).toMatchObject({ cwd: '/task-output', isolated: true });
    expect(done.directory.project).toBe(first.directory.project);
    expect(done.previousDirectory).toEqual(first.directory);
    expect(authorize).toHaveBeenCalledTimes(2);
    expect(fixture.prompts[1]!.sessionId).toBeUndefined();
    expect(fixture.prompts[1]!.cwd).toBe('/task-output');
    expect(fixture.prompts[1]!.prompt).toContain(fixture.request.text);
    expect(taskAtInstruction(done, done.turns![0]!.id).directory).toEqual(first.directory);
    expect(taskAtInstruction(done, done.turns![1]!.id).directory).toEqual(done.directory);
    const input = fixture.events.find(
      (event) => event.kind === 'input' && event.instructionId === done.turns![1]!.id,
    )!;
    expect(input.directory).toEqual(done.directory);
    expect(input.text).toBe(fixture.prompts[1]!.prompt);
  } finally {
    await manager.dispose();
  }
});

it('结果不确定的旧任务仍阻止续作，不能借目录迁移绕过恢复确认', async () => {
  const fixture = managerFixture();
  const isolate = vi.fn(async (_id, directory) => ({ ...directory, isolated: true }));
  const manager = createExternalManager({
    ...fixture.options,
    workspace: { ...fixture.options.workspace, isolate },
  });
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    await manager.repository.patch(task.id, { deliveryBlocked: true, status: 'failed', queue: [] });
    await expect(manager.send(task.id, 'owner', '继续', async () => true)).rejects.toThrow();
    expect(isolate).not.toHaveBeenCalled();
  } finally {
    await manager.dispose();
  }
});
