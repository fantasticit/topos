/**
 * **模型优先绑定 → 外部任务。** 不需要用户档案：按引擎与模型合成执行者；档位来自绑定（每一档都
 * 显式给出，绝不落到「不给即最宽」）；执行目录就是工作区根，既不建隔离目录，续作时也不迁过去。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { SessionEnginePermission } from '@topos/plugin-contract';

import { accessOfPermission } from '@/engine/engines.js';
import { addExtraDir, adoptExtraDirsDraft, readExtraDirs, removeExtraDir } from '@/extra-dirs.js';
import { createDirectSubmitter } from '@/direct.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import type { ExecutionDirectory } from '@/workspace.js';
import { managerFixture } from '@test/manager-fixture.js';

async function rig(permission: SessionEnginePermission = 'ask-outside') {
  const fixture = managerFixture();
  const prepared: string[] = [];
  const isolated: string[] = [];
  const options = {
    ...fixture.options,
    workspace: {
      ...fixture.options.workspace,
      // 生产实现在这里建工作树或独立目录；模型优先任务一次都不该走到。
      async prepare(id: string, project: string): Promise<ExecutionDirectory> {
        prepared.push(id);
        return { project, cwd: `${project}/isolated-${id}`, isolated: true };
      },
      async isolate(id: string, directory: ExecutionDirectory): Promise<ExecutionDirectory> {
        isolated.push(id);
        return { ...directory, cwd: `${directory.project}/isolated-${id}`, isolated: true };
      },
    },
  };
  const manager = createExternalManager(options);
  fixture.connect(manager.executor);
  const project = fixture.request.project;
  const binding = {
    engine: 'external' as const,
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: 'engine-session',
    agent: 'engine:codex',
    project,
    engineModel: { engineId: 'codex', ref: 'codex:gpt-test', model: 'gpt-test', permission },
  };
  await bindExternalSession(fixture.docs, binding);
  // 档案表里一个都没有：模型优先会话不依赖用户配置的档案。
  const submit = createDirectSubmitter(manager);
  return { fixture, manager, submit, prepared, isolated, project, binding };
}

describe('模型优先任务', () => {
  it('合成执行者、显式档位、在工作区根执行且不建隔离目录', async () => {
    const { fixture, manager, submit, prepared, project } = await rig();
    try {
      const task = await submit('engine-session', 'workspace', '第一句', async () => true);
      await manager.wait(task.id, 'engine-session');
      expect(task.profile).toMatchObject({ name: 'Codex', provider: 'codex', model: 'gpt-test' });
      expect(task.access).toEqual(accessOfPermission('ask-outside'));
      expect(task.directory).toMatchObject({ project, cwd: project });
      expect(task.directory.isolated).not.toBe(true);
      expect(prepared).toEqual([]);
      expect(fixture.prompts[0]?.cwd).toBe(project);
      expect(fixture.prompts[0]?.access).toEqual(accessOfPermission('ask-outside'));
    } finally {
      await manager.dispose();
    }
  });

  it('下一句换了档位：任务档位随之更新，续作不迁去隔离目录', async () => {
    const { fixture, manager, submit, isolated, project, binding } = await rig();
    try {
      const task = await submit('engine-session', 'workspace', '第一句', async () => true);
      await manager.wait(task.id, 'engine-session');
      await bindExternalSession(fixture.docs, {
        ...binding,
        taskId: task.id,
        engineModel: { ...binding.engineModel, permission: 'native-auto' },
      });
      const seen: unknown[] = [];
      const next = await submit('engine-session', 'workspace', '第二句', async (request) => {
        seen.push(request.task.access);
        return true;
      });
      await manager.wait(next.id, 'engine-session');
      expect(next.id).toBe(task.id);
      expect(seen).toEqual([accessOfPermission('native-auto')]);
      expect(fixture.prompts.at(-1)?.access).toEqual(accessOfPermission('native-auto'));
      expect(fixture.prompts.at(-1)?.cwd).toBe(project);
      expect(isolated).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  it('绑定上的推理强度进到交给程序的那一轮；下一句换了强度，续作按新强度传参', async () => {
    const { fixture, manager, submit, binding } = await rig();
    try {
      await bindExternalSession(fixture.docs, {
        ...binding,
        engineModel: { ...binding.engineModel, effort: 'high' },
      });
      const task = await submit('engine-session', 'workspace', '第一句', async () => true);
      await manager.wait(task.id, 'engine-session');
      expect(fixture.prompts.at(-1)?.profile.effort).toBe('high');
      await bindExternalSession(fixture.docs, {
        ...binding,
        taskId: task.id,
        engineModel: { ...binding.engineModel, effort: 'xhigh' },
      });
      const next = await submit('engine-session', 'workspace', '第二句', async () => true);
      await manager.wait(next.id, 'engine-session');
      expect(next.id).toBe(task.id);
      expect(fixture.prompts.at(-1)?.profile.effort).toBe('xhigh');
    } finally {
      await manager.dispose();
    }
  });
});

describe('附加工作目录（E8）', () => {
  it('会话清单里可用的目录进本轮 access：失效的与工作区内的跳过；续作时随清单更新', async () => {
    const { fixture, manager, submit, project, binding } = await rig();
    const scope = { userId: 'local', workspaceId: 'workspace', sessionId: 'engine-session' };
    const outside = await mkdtemp(path.join(tmpdir(), 'topos-extra-'));
    const later = await mkdtemp(path.join(tmpdir(), 'topos-extra-'));
    try {
      await addExtraDir(fixture.docs, scope, outside);
      await addExtraDir(fixture.docs, scope, path.join(outside, 'missing'));
      await addExtraDir(fixture.docs, scope, path.join(project, 'src'));
      const task = await submit('engine-session', 'workspace', '第一句', async () => true);
      await manager.wait(task.id, 'engine-session');
      await bindExternalSession(fixture.docs, { ...binding, taskId: task.id });
      await addExtraDir(fixture.docs, scope, later);
      const next = await submit('engine-session', 'workspace', '第二句', async () => true);
      await manager.wait(next.id, 'engine-session');
      expect([fixture.prompts[0]?.access, fixture.prompts.at(-1)?.access]).toEqual([
        { ...accessOfPermission('ask-outside'), extraDirs: [outside] },
        { ...accessOfPermission('ask-outside'), extraDirs: [outside, later] },
      ]);
    } finally {
      await manager.dispose();
      await rm(outside, { recursive: true, force: true });
      await rm(later, { recursive: true, force: true });
    }
  });

  it('新任务的草稿在第一次绑定时收进会话，草稿随即清空', async () => {
    const { fixture } = await rig();
    const draft = { userId: 'local', workspaceId: 'workspace' };
    const dir = await mkdtemp(path.join(tmpdir(), 'topos-extra-'));
    try {
      await addExtraDir(fixture.docs, draft, dir);
      await adoptExtraDirsDraft(fixture.docs, { ...draft, sessionId: 'new-session' });
      expect([
        await readExtraDirs(fixture.docs, { ...draft, sessionId: 'new-session' }),
        await readExtraDirs(fixture.docs, draft),
      ]).toEqual([[dir], []]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('同一目录与已知工作区内的子目录不重复添加；移除只去掉那一项', async () => {
    const { fixture, project } = await rig();
    const scope = { userId: 'local', workspaceId: 'workspace', sessionId: 's' };
    await addExtraDir(fixture.docs, scope, '/opt/one');
    await addExtraDir(fixture.docs, scope, '/opt/one/');
    await addExtraDir(fixture.docs, scope, path.join(project, 'src'), project);
    await addExtraDir(fixture.docs, scope, '/opt/two');
    const added = await readExtraDirs(fixture.docs, scope);
    const removed = await removeExtraDir(fixture.docs, scope, '/opt/one');
    expect([added, removed]).toEqual([['/opt/one', '/opt/two'], ['/opt/two']]);
    await expect(addExtraDir(fixture.docs, scope, 'relative/dir')).rejects.toThrow();
  });
});
