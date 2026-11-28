import plugin from '@/plugin.js';
import { memoryConfigOf } from '@/runtime.js';
import type { PluginRegistrar, PluginRunContribution } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import { instanceMemoryControl, instanceMemoryForSession } from '@/instance-memory.js';
import { createMemoryRepository } from '@/repository.js';
import { userMemoryDirOf, workspaceMemoryDirOf } from '@/paths.js';
import type { PluginControlContext } from '@topos/plugin-node-api';

let fixture: AgentFixture | undefined;
afterEach(async () => fixture?.cleanup());

async function setup() {
  fixture = await makeAgentFixture({ attempts: [] });
  const f = fixture;
  const owner = '@topos/example';
  const context: PluginControlContext = {
    home: f.runtime.home,
    runtime: f.runtime,
    userId: f.workspace.userId,
    workspaceId: f.workspace.workspaceId,
    peerCaller: { id: owner, generation: 1, version: '0.0.1' },
    workspace: { contextOf: async () => f.workspace } as never,
  };
  const scope = (instanceId: string) => ({ kind: 'instance', owner, instanceId });
  const call = (method: string, params: Record<string, unknown>) =>
    instanceMemoryControl.handle(context, method, {
      workspaceId: f.workspace.workspaceId,
      ...params,
    });
  return { f, context, scope, call };
}

describe('实例记忆公开契约', () => {
  it('公开控制编辑与删除只影响指定实例，过期修订不能覆盖或删除记录', async () => {
    const { scope, call } = await setup();
    const record = (await call('memory.instances.create', {
      scope: scope('a'),
      text: '初始约定',
    })) as { id: string; revision: number };
    const updated = (await call('memory.instances.update', {
      scope: scope('a'),
      id: record.id,
      expectedRevision: record.revision,
      text: '修改后的约定',
    })) as { id: string; revision: number; text: string };
    expect(updated).toMatchObject({ id: record.id, text: '修改后的约定' });
    expect(updated.revision).toBe(record.revision + 1);
    expect(await call('memory.instances.list', { scope: scope('a') })).toEqual([updated]);
    expect(await call('memory.instances.list', { scope: scope('b') })).toEqual([]);
    await expect(
      call('memory.instances.update', {
        scope: scope('a'),
        id: record.id,
        expectedRevision: record.revision,
        text: '过期覆盖',
      }),
    ).rejects.toMatchObject({ code: 'revision-conflict' });
    await expect(
      call('memory.instances.remove', {
        scope: scope('a'),
        id: record.id,
        expectedRevision: record.revision,
      }),
    ).rejects.toMatchObject({ code: 'revision-conflict' });
    expect(await call('memory.instances.list', { scope: scope('a') })).toEqual([updated]);
    expect(
      await call('memory.instances.remove', {
        scope: scope('a'),
        id: record.id,
        expectedRevision: updated.revision,
      }),
    ).toEqual({ removed: true });
    expect(await call('memory.instances.list', { scope: scope('a') })).toEqual([]);
  });

  it('绑定持久化，两个实例互不串用且不召回普通任务记忆', async () => {
    const { f, scope, call } = await setup();
    await call('memory.instances.bind', { scope: scope('a'), sessionId: 'a-session' });
    await call('memory.instances.bind', { scope: scope('b'), sessionId: 'b-session' });
    await call('memory.instances.create', { scope: scope('a'), text: '甲的独立约定' });
    await call('memory.instances.create', { scope: scope('b'), text: '乙的独立约定' });
    const global = createMemoryRepository({
      docs: f.runtime.docs,
      userMemoryDir: userMemoryDirOf(f.runtime.layout.user(f.workspace.userId)),
      workspaceMemoryDir: workspaceMemoryDirOf(f.workspace.scope.paths),
      workspaceId: f.workspace.workspaceId,
    });
    await global.create({ scope: 'workspace', text: '普通任务的秘密' });
    await global.create({ scope: 'user', text: '普通任务的用户级记忆' });
    const a = await instanceMemoryForSession(f.workspace, 'a-session');
    const b = await instanceMemoryForSession(f.workspace, 'b-session');
    expect((await a!.repository.list('workspace')).map((one) => one.text)).toEqual([
      '甲的独立约定',
    ]);
    expect((await b!.repository.list('workspace')).map((one) => one.text)).toEqual([
      '乙的独立约定',
    ]);
    expect(await a!.repository.list('user')).toEqual([]);
    expect(await instanceMemoryForSession(f.workspace, 'ordinary-session')).toBeUndefined();
    await expect(
      a!.repository.create({ scope: 'user', text: '不允许修改背景' }),
    ).rejects.toMatchObject({ code: 'scope-forbidden' });
  });

  it('显式用户背景可共享，普通任务的用户级记忆仍不进入实例', async () => {
    const { f, scope, call } = await setup();
    await call('memory.instances.bind', { scope: scope('a'), sessionId: 'a' });
    await call('memory.instances.bind', { scope: scope('b'), sessionId: 'b' });
    await call('memory.instances.background.update', {
      scope: scope('a'),
      text: '偏好：给出验证依据',
    });
    expect(await call('memory.instances.background.get', { scope: scope('b') })).toMatchObject({
      text: '偏好：给出验证依据',
    });
    const a = await instanceMemoryForSession(f.workspace, 'a');
    const b = await instanceMemoryForSession(f.workspace, 'b');
    expect((await a!.repository.list('user')).map((one) => one.text)).toEqual([
      '偏好：给出验证依据',
    ]);
    expect(await b!.repository.list('user')).toEqual(await a!.repository.list('user'));
    expect(await a!.repository.list('workspace')).toEqual([]);
  });

  it('正式运行贡献消费持久绑定，普通会话保持默认仓储', async () => {
    const { f, scope, call } = await setup();
    await call('memory.instances.bind', { scope: scope('a'), sessionId: f.session.sessionId });
    await call('memory.instances.create', { scope: scope('a'), text: '运行接线记录' });
    let run: PluginRunContribution | undefined;
    await plugin.activate({
      register: (kind, id, value) => {
        if (kind === 'run' && id === 'memory-model-context') {
          run = value as PluginRunContribution;
        }
        return { revoke() {} };
      },
    } as PluginRegistrar);
    const facts = {
      workspace: f.workspace,
      sessionId: f.session.sessionId,
      experts: {} as never,
      expertPackages: [],
      model: {},
      policy: {},
    };
    const isolated = await run!.materialize(facts);
    const regular = await run!.materialize({ ...facts, sessionId: 'ordinary' });
    const repository = memoryConfigOf({ extensions: isolated.extensions })!.repository;
    expect((await repository!.list('workspace')).map((one) => one.text)).toEqual(['运行接线记录']);
    expect(memoryConfigOf({ extensions: regular.extensions })!.repository).toBeUndefined();
    expect(isolated.optionalExpertToolNames).toEqual([
      'memory_write',
      'memory_search',
      'memory_update',
      'memory_remove',
    ]);
    expect(regular.optionalExpertToolNames).toBeUndefined();
  });

  it('拒绝伪造命名空间、直接调用与重新归属已有绑定', async () => {
    const { context, scope, call } = await setup();
    await expect(
      call('memory.instances.list', { scope: { ...scope('a'), owner: '@topos/other' } }),
    ).rejects.toMatchObject({ code: 'INSTANCE_SCOPE_FORBIDDEN' });
    await expect(
      instanceMemoryControl.handle({ ...context, peerCaller: undefined }, 'memory.instances.list', {
        scope: scope('a'),
      }),
    ).rejects.toMatchObject({ code: 'INSTANCE_SCOPE_FORBIDDEN' });
    await call('memory.instances.bind', { scope: scope('a'), sessionId: 'same' });
    await expect(
      call('memory.instances.bind', { scope: scope('b'), sessionId: 'same' }),
    ).rejects.toMatchObject({ code: 'INSTANCE_SCOPE_CONFLICT' });
  });
});
