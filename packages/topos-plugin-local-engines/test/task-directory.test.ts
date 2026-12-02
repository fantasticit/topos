import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { prepareTaskDirectory, taskAtInstruction } from '@/task-directory.js';
import type { ExecutionDirectory, WorkspaceManager } from '@/workspace.js';
import { managerFixture } from '@test/manager-fixture.js';

function workspaceOf(prepare: WorkspaceManager['prepare']): WorkspaceManager {
  return {
    prepare,
    async materialize() {},
    exclusive: async (_directory, _signal, action) => action(),
  };
}

it('直接在工作区执行：执行目录就是工作区根，不经工作区管理器', async () => {
  const prepare = vi.fn(async (_id: string, project: string): Promise<ExecutionDirectory> => ({
    project,
    cwd: `${project}/isolated`,
    isolated: true,
  }));
  const directory = await prepareTaskDirectory(workspaceOf(prepare), 'task-1', {
    project: '/workspace',
    inPlace: true,
  });
  expect(directory).toEqual({ project: '/workspace', cwd: '/workspace', inPlace: true });
  expect(prepare).not.toHaveBeenCalled();
});

it('不是直接执行的任务交给工作区管理器取目录', async () => {
  const prepare = vi.fn(async (_id: string, project: string): Promise<ExecutionDirectory> => ({
    project,
    cwd: `${project}/isolated`,
    isolated: true,
  }));
  const directory = await prepareTaskDirectory(workspaceOf(prepare), 'task-1', {
    project: '/workspace',
  });
  expect(prepare).toHaveBeenCalledWith('task-1', '/workspace');
  expect(directory).toMatchObject({ cwd: '/workspace/isolated', isolated: true });
});

it('引擎任务从派发入口起就在工作区根执行，续作仍在同一目录', async () => {
  const fixture = managerFixture();
  const prepare = vi.fn(fixture.options.workspace.prepare);
  const manager = createExternalManager({
    ...fixture.options,
    workspace: { ...fixture.options.workspace, prepare },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch({ ...fixture.request, inPlace: true }, async () => true);
    await manager.wait(task.id, 'owner');
    await manager.send(task.id, 'owner', '继续', async () => true);
    const done = await manager.wait(task.id, 'owner');
    expect(prepare).not.toHaveBeenCalled();
    expect(done.directory).toEqual({
      project: fixture.request.project,
      cwd: fixture.request.project,
      inPlace: true,
    });
    expect(fixture.prompts.map((turn) => turn.cwd)).toEqual([
      fixture.request.project,
      fixture.request.project,
    ]);
    expect(taskAtInstruction(done, done.turns![1]!.id).directory).toEqual(done.directory);
  } finally {
    await manager.dispose();
  }
});

it('结果不确定的任务阻止续作，必须先明确恢复', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  try {
    const task = await manager.dispatch({ ...fixture.request, inPlace: true }, async () => true);
    await manager.repository.patch(task.id, { deliveryBlocked: true, status: 'failed', queue: [] });
    await expect(manager.send(task.id, 'owner', '继续', async () => true)).rejects.toThrow();
  } finally {
    await manager.dispose();
  }
});
