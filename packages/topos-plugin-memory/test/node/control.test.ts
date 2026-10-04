import { afterEach, describe, expect, it } from 'vitest';

import type { PluginControlContext } from '@topos/plugin-node-api';

import { memoryControl } from '@/node/control.js';
import { createNodeMemoryPersistence } from '@/node/persistence.js';

import { makeAgentFixture, type AgentFixture } from '../support/agent.js';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function contextOf(agent: AgentFixture): PluginControlContext {
  return {
    home: agent.runtime.home,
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

describe('记忆插件控制面', () => {
  it('在用户与工作区 scope 完成 CRUD、检索和历史，并保留修订 CAS 错误', async () => {
    fixture = await makeAgentFixture();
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
    fixture = await makeAgentFixture();
    const context = contextOf(fixture);
    const persistence = createNodeMemoryPersistence(fixture.run);
    await persistence.repository.create({
      id: 'healthy',
      scope: 'workspace',
      text: '健康记录',
      source: 'user',
    });
    await fixture.runtime.docs.write(
      `${fixture.workspace.scope.paths.memory}/records/id-626164.json`,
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
      `${fixture.workspace.scope.paths.memory}/proposals/id-626164.json`,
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
});
