import { afterEach, describe, expect, it } from 'vitest';

import type { PluginControlContext } from '@topos/plugin-node-api';

import { memoryControl } from '@/node/control.js';
import { createNodeMemoryPersistence } from '@/node/persistence.js';

import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function contextOf(agent: AgentFixture): PluginControlContext {
  return {
    home: agent.runtime.home,
    models: { require: async () => undefined, isBound: async () => true },
    capabilities: { isEnabled: async () => true, isAvailable: async () => true },
    runtime: agent.runtime,
    userId: agent.workspace.scope.userId,
    workspaceId: agent.workspace.scope.workspaceId,
    workspace: {
      rootOf: async () => agent.workspace.scope.root,
      contextOf: async () => agent.workspace,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
}

function call(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  return memoryControl.handle(context, method, params);
}

async function expectControlError(
  promise: Promise<unknown>,
  code: string,
  rpcCode?: number,
): Promise<void> {
  await expect(promise).rejects.toMatchObject({
    code,
    ...(rpcCode === undefined ? {} : { rpcCode }),
  });
}

describe('记忆插件控制面', () => {
  it('设置缺省关闭，且只在当前 home 的 owner 文档中往返', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);

    await expect(call(context, 'memory.settings.get', {})).resolves.toEqual({
      proposalFormation: false,
      proposalFormationBlockedReason: null,
    });
    await fixture.runtime.docs.write('plugin-settings/memory.json', '{');
    await expect(call(context, 'memory.settings.get', {})).resolves.toEqual({
      proposalFormation: false,
      proposalFormationBlockedReason: null,
    });
    await expect(
      call(context, 'memory.settings.update', { proposalFormation: true }),
    ).resolves.toMatchObject({ proposalFormation: true });
    await expect(call(context, 'memory.settings.get', {})).resolves.toEqual({
      proposalFormation: true,
      proposalFormationBlockedReason: null,
    });
    await expect(
      call(context, 'memory.settings.update', { proposalFormation: false }),
    ).resolves.toMatchObject({ proposalFormation: false });

    const isolated = await makeAgentFixture({ attempts: [] });
    try {
      await expect(call(contextOf(isolated), 'memory.settings.get', {})).resolves.toEqual({
        proposalFormation: false,
        proposalFormationBlockedReason: null,
      });
    } finally {
      await isolated.cleanup();
    }
  });

  it('设置文档坏值 fail closed，更新参数也必须是布尔值', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    await fixture.runtime.docs.write(
      'plugin-settings/memory.json',
      JSON.stringify({ version: 1, proposalFormation: 'yes' }),
    );

    await expect(call(context, 'memory.settings.get', {})).resolves.toEqual({
      proposalFormation: false,
      proposalFormationBlockedReason: null,
    });
    await expect(
      call(context, 'memory.settings.update', { proposalFormation: 'yes' }),
    ).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
      rpcCode: -32602,
      message: '记忆候选设置格式无效。请重新切换该选项后重试。',
    });
  });

  it('更新私有设置不会读改写平台配置', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    const platformConfig = JSON.stringify({ preserved: { value: 7 } });
    await fixture.runtime.docs.write('config.json', platformConfig);

    await call(context, 'memory.settings.update', { proposalFormation: true });

    await expect(fixture.runtime.docs.read('config.json')).resolves.toBe(platformConfig);
    await expect(fixture.runtime.docs.read('plugin-settings/memory.json')).resolves.toContain(
      '"proposalFormation": true',
    );
  });

  it('在用户与工作区 scope 完成 CRUD、检索和历史，并保留修订 CAS 错误', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    const created = (await call(context, 'memory.create', {
      scope: 'workspace',
      text: '当前工程使用 pnpm',
      tags: ['构建'],
      recall: 'always',
    })) as { readonly id: string; readonly revision: number };

    expect(created).toMatchObject({ revision: 1, scope: 'workspace', source: 'user' });
    expect(
      await call(context, 'memory.list', { scope: 'workspace', includeProblems: true }),
    ).toEqual({ records: [created], problems: [] });

    const updated = await call(context, 'memory.update', {
      scope: 'workspace',
      id: created.id,
      expectedRevision: 1,
      text: '当前工程使用 pnpm build',
    });
    expect(updated).toMatchObject({ revision: 2, text: '当前工程使用 pnpm build' });
    expect(
      await call(context, 'memory.search', {
        scope: 'workspace',
        query: 'pnpm build',
      }),
    ).toEqual([updated]);
    expect(await call(context, 'memory.history', { scope: 'workspace', id: created.id })).toEqual({
      revisions: expect.arrayContaining([
        expect.objectContaining({ operation: 'add' }),
        expect.objectContaining({ operation: 'update' }),
      ]),
      problems: [],
    });

    await expect(
      call(context, 'memory.update', {
        scope: 'workspace',
        id: created.id,
        expectedRevision: 1,
        text: '过期覆盖',
      }),
    ).rejects.toMatchObject({ code: 'MEMORY_REVISION_CONFLICT', rpcCode: -32602 });
    const conflict = await call(context, 'memory.update', {
      scope: 'workspace',
      id: created.id,
      expectedRevision: 1,
      text: '过期覆盖',
    }).catch((error: Error) => error);
    expect(conflict).toBeInstanceOf(Error);
    expect((conflict as Error).message).not.toContain(created.id);
    expect((conflict as Error).cause).toMatchObject({ code: 'revision-conflict' });
    await expect(call(context, 'memory.list', { scope: 'session' })).rejects.toMatchObject({
      code: 'MEMORY_SCOPE_NOT_PERSISTENT',
      rpcCode: -32602,
    });
    expect(
      await call(context, 'memory.remove', {
        scope: 'workspace',
        id: created.id,
        expectedRevision: 2,
      }),
    ).toEqual({ removed: true });

    const userRecord = await call(context, 'memory.create', {
      scope: 'user',
      text: '偏好简洁输出',
    });
    expect(await call(context, 'memory.list', { scope: 'user' })).toEqual([userRecord]);
  });

  it('隔离损坏记录与候选，并让候选只在接受后修改正式记忆', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    const persistence = createNodeMemoryPersistence(fixture.run);
    await persistence.repository.create({
      id: 'healthy',
      scope: 'workspace',
      text: '健康记录',
      source: 'user',
    });
    await fixture.runtime.docs.write(
      `${fixture.workspace.scope.paths.dataDir('memory')}/records/id-626164.json`,
      '{',
    );
    const accepted = await persistence.proposals.create({
      id: 'candidate-accept',
      operation: 'add',
      suggested: { scope: 'workspace', text: '接受后写入' },
      reason: '已确认规则',
      source: {
        sessionId: fixture.session.log.sessionId,
        runId: fixture.run.runId,
        fromSeq: 1,
        toSeq: 1,
        promptVersion: 'memory-organizer/1',
      },
    });
    const rejected = await persistence.proposals.create({
      id: 'candidate-reject',
      operation: 'add',
      suggested: { scope: 'workspace', text: '拒绝后不得写入' },
      reason: '不采用',
      source: {
        sessionId: fixture.session.log.sessionId,
        runId: fixture.run.runId,
        fromSeq: 2,
        toSeq: 2,
        promptVersion: 'memory-organizer/1',
      },
    });
    await fixture.runtime.docs.write(
      `${fixture.workspace.scope.paths.dataDir('memory')}/proposals/id-626164.json`,
      '{',
    );

    const records = (await call(context, 'memory.list', {
      scope: 'workspace',
      includeProblems: true,
    })) as { readonly records: readonly { readonly id: string }[]; readonly problems: unknown[] };
    expect(records.records.map((record) => record.id)).toEqual(['healthy']);
    expect(records.problems).toHaveLength(1);

    const proposals = (await call(context, 'memory.proposals.list', {
      status: 'pending',
    })) as { readonly proposals: readonly { readonly id: string }[]; readonly problems: unknown[] };
    expect(proposals.proposals.map((proposal) => proposal.id).sort()).toEqual([
      accepted.id,
      rejected.id,
    ]);
    expect(proposals.problems).toHaveLength(1);

    await call(context, 'memory.proposals.accept', { id: accepted.id });
    await call(context, 'memory.proposals.reject', { id: rejected.id });
    const listed = (await call(context, 'memory.list', { scope: 'workspace' })) as readonly {
      readonly text: string;
    }[];
    expect(listed.map((record) => record.text).sort()).toEqual(['健康记录', '接受后写入']);
  });

  it('在接触仓储前拒绝无效参数，并为未知方法返回稳定控制错误', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    const created = (await call(context, 'memory.create', {
      scope: 'workspace',
      text: '参数校验基线',
    })) as { readonly id: string };
    const invalidCases = [
      ['memory.list', { scope: 'workspace', workspaceId: 7 }],
      ['memory.create', { scope: 'workspace', text: 'x', recall: 'sometimes' }],
      ['memory.create', { scope: 'workspace', text: 'x', tags: 'not-an-array' }],
      ['memory.create', { scope: 'workspace', text: 'x', tags: [''] }],
      ['memory.search', { scope: 'workspace', query: 'x', limit: 0 }],
      ['memory.search', { scope: 'workspace', query: 'x', limit: 1.5 }],
      ['memory.remove', { scope: 'workspace', id: created.id }],
      ['memory.remove', { scope: 'workspace', id: created.id, expectedRevision: '1' }],
      ['memory.update', { scope: 'workspace', id: created.id }],
      ['memory.proposals.list', { status: 'unknown' }],
    ] as const;
    for (const [method, params] of invalidCases) {
      await expectControlError(call(context, method, params), 'INVALID_PARAMS', -32602);
    }

    await expectControlError(
      call(context, 'memory.list', { scope: 'run' }),
      'MEMORY_SCOPE_NOT_PERSISTENT',
      -32602,
    );
    await expectControlError(
      call(context, 'memory.unknown', { scope: 'workspace', id: created.id }),
      'METHOD_NOT_FOUND',
      -32601,
    );
    await expectControlError(
      call(context, 'memory.proposals.unknown', { id: 'unknown' }),
      'METHOD_NOT_FOUND',
      -32601,
    );
  });

  it('缺少运行时、用户或工作区能力时 fail closed，且不吞掉平台异常', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const complete = contextOf(fixture);
    await expectControlError(
      call({ home: fixture.runtime.home }, 'memory.list', { scope: 'user' }),
      'MEMORY_RUNTIME_UNAVAILABLE',
    );
    await expectControlError(
      call({ home: fixture.runtime.home, runtime: fixture.runtime }, 'memory.list', {
        scope: 'user',
      }),
      'MEMORY_RUNTIME_UNAVAILABLE',
    );
    await expectControlError(
      call(
        {
          home: fixture.runtime.home,
          runtime: fixture.runtime,
          userId: fixture.workspace.scope.userId,
        },
        'memory.list',
        { scope: 'workspace' },
      ),
      'NO_WORKSPACE',
    );
    await expectControlError(
      call(
        {
          runtime: fixture.runtime,
          home: fixture.runtime.home,
          userId: fixture.workspace.scope.userId,
          workspaceId: fixture.workspace.scope.workspaceId,
        },
        'memory.list',
        { scope: 'workspace' },
      ),
      'MEMORY_WORKSPACE_UNAVAILABLE',
    );
    await expectControlError(
      call(
        {
          home: fixture.runtime.home,
          runtime: fixture.runtime,
          userId: fixture.workspace.scope.userId,
        },
        'memory.proposals.list',
        {},
      ),
      'NO_WORKSPACE',
    );
    await expectControlError(
      call(
        {
          ...complete,
          workspace: { ...complete.workspace!, contextOf: async () => undefined as never },
        },
        'memory.proposals.list',
        {},
      ),
      'NO_WORKSPACE',
    );

    const platformFailure = new Error('workspace adapter failed');
    await expect(
      call(
        {
          ...complete,
          workspace: {
            ...complete.workspace!,
            contextOf: async () => {
              throw platformFailure;
            },
          },
        },
        'memory.list',
        { scope: 'workspace' },
      ),
    ).rejects.toMatchObject({ code: 'MEMORY_OPERATION_FAILED', cause: platformFailure });

    await expectControlError(
      call(
        {
          ...complete,
          workspace: {
            ...complete.workspace!,
            contextOf: async () => {
              throw { code: 'write-conflict', message: 'concurrent writer' };
            },
          },
        },
        'memory.list',
        { scope: 'workspace' },
      ),
      'MEMORY_WRITE_CONFLICT',
      -32602,
    );
    await expectControlError(
      call(
        {
          ...complete,
          workspace: {
            ...complete.workspace!,
            contextOf: async () => {
              throw { code: 'corrupt-record', message: 'broken document' };
            },
          },
        },
        'memory.list',
        { scope: 'workspace' },
      ),
      'MEMORY_OPERATION_FAILED',
      -32602,
    );
  });

  it('对不存在的记录和候选返回可区分结果，并按状态筛选审核结果', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    await expectControlError(
      call(context, 'memory.update', {
        scope: 'workspace',
        id: 'missing',
        expectedRevision: 1,
        text: '不会写入',
      }),
      'MEMORY_NOT_FOUND',
      -32602,
    );
    expect(
      await call(context, 'memory.remove', {
        scope: 'workspace',
        id: 'missing',
        expectedRevision: 1,
      }),
    ).toEqual({ removed: false });
    expect(await call(context, 'memory.proposals.accept', { id: 'missing' })).toBeNull();
    expect(await call(context, 'memory.proposals.reject', { id: 'missing' })).toBeNull();

    const persistence = createNodeMemoryPersistence(fixture.run);
    const accept = await persistence.proposals.create({
      id: 'accepted-filter',
      operation: 'add',
      suggested: { scope: 'workspace', text: '接受项' },
      reason: '确认',
      source: {
        sessionId: fixture.session.log.sessionId,
        runId: fixture.run.runId,
        fromSeq: 1,
        toSeq: 1,
        promptVersion: 'memory-organizer/1',
      },
    });
    const reject = await persistence.proposals.create({
      id: 'rejected-filter',
      operation: 'add',
      suggested: { scope: 'workspace', text: '拒绝项' },
      reason: '否决',
      source: {
        sessionId: fixture.session.log.sessionId,
        runId: fixture.run.runId,
        fromSeq: 2,
        toSeq: 2,
        promptVersion: 'memory-organizer/1',
      },
    });
    await call(context, 'memory.proposals.accept', { id: accept.id });
    await call(context, 'memory.proposals.reject', { id: reject.id });

    const accepted = (await call(context, 'memory.proposals.list', {
      status: 'accepted',
    })) as { readonly proposals: readonly { readonly id: string }[] };
    const rejected = (await call(context, 'memory.proposals.list', {
      status: 'rejected',
    })) as { readonly proposals: readonly { readonly id: string }[] };
    expect(accepted.proposals.map((proposal) => proposal.id)).toEqual([accept.id]);
    expect(rejected.proposals.map((proposal) => proposal.id)).toEqual([reject.id]);
    const all = (await call(context, 'memory.proposals.list', {
      workspaceId: fixture.workspace.scope.workspaceId,
    })) as { readonly proposals: readonly { readonly id: string }[] };
    expect(all.proposals.map((proposal) => proposal.id).sort()).toEqual([accept.id, reject.id]);
  });

  it('检索保留损坏项诊断、limit 和用户更新的 recall/tags', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = contextOf(fixture);
    const first = (await call(context, 'memory.create', {
      scope: 'workspace',
      text: 'alpha build command',
      tags: [' 初始 '],
    })) as { readonly id: string };
    await call(context, 'memory.create', {
      scope: 'workspace',
      text: 'alpha secondary command',
    });
    await fixture.runtime.docs.write(
      `${fixture.workspace.scope.paths.dataDir('memory')}/records/id-626164.json`,
      '{',
    );

    const search = (await call(context, 'memory.search', {
      scope: 'workspace',
      query: 'alpha command',
      limit: 1,
      includeProblems: true,
    })) as { readonly records: readonly { readonly id: string }[]; readonly problems: unknown[] };
    expect(search.records).toHaveLength(1);
    expect(search.problems).toHaveLength(1);

    const updated = await call(context, 'memory.update', {
      scope: 'workspace',
      id: first.id,
      expectedRevision: 1,
      recall: 'always',
      tags: [' 稳定 ', '命令'],
    });
    expect(updated).toMatchObject({ recall: 'always', tags: ['稳定', '命令'], source: 'user' });

    const userOnlyContext: PluginControlContext = {
      home: fixture.runtime.home,
      runtime: fixture.runtime,
      userId: fixture.workspace.scope.userId,
    };
    expect(await call(userOnlyContext, 'memory.list', { scope: 'user' })).toEqual([]);
  });
});
