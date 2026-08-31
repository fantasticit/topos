import { describe, expect, it } from 'vitest';

import { createMemoryProposalRepository, createMemoryRepository } from '@topos/plugin-memory';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

function resultOf(reply: Awaited<ReturnType<typeof dispatchControl>>): unknown {
  return 'result' in reply ? reply.result : null;
}

describe('记忆经控制面管理', () => {
  it('未选择工作区时拒绝工作区记忆，不会写入用户仓储', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-memory.create',
        params: { scope: 'workspace', text: '不应落盘' },
      });

      expect(reply).toEqual({
        jsonrpc: '2.0',
        id: 1,
        error: expect.objectContaining({ data: expect.objectContaining({ code: 'NO_WORKSPACE' }) }),
      });
      const userRecords = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: '@topos/plugin-memory.list',
          params: { scope: 'user', includeProblems: true },
        }),
      );
      expect(userRecords).toEqual({ records: [], problems: [] });
    });
  });

  it('创建、列出、按修订更新、检索、查看历史并删除', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const createReply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-memory.create',
        params: {
          scope: 'workspace',
          workspaceId: 'w1',
          text: '当前工程统一使用 pnpm',
          tags: ['构建'],
          recall: 'always',
        },
      });
      expect(createReply).toEqual({ jsonrpc: '2.0', id: 1, result: expect.anything() });
      const created = resultOf(createReply) as { id: string; revision: number };
      expect(created).toMatchObject({
        revision: 1,
        scope: 'workspace',
        recall: 'always',
        source: 'user',
      });

      const listed = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: '@topos/plugin-memory.list',
          params: { scope: 'workspace', workspaceId: 'w1', includeProblems: true },
        }),
      );
      expect(listed).toEqual({ records: [created], problems: [] });

      const updated = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: '@topos/plugin-memory.update',
          params: {
            scope: 'workspace',
            workspaceId: 'w1',
            id: created.id,
            expectedRevision: 1,
            text: '当前工程统一使用 pnpm build',
            tags: ['构建', '已核对'],
            recall: 'relevant',
          },
        }),
      );
      expect(updated).toMatchObject({ revision: 2, text: '当前工程统一使用 pnpm build' });

      const searched = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 4,
          method: '@topos/plugin-memory.search',
          params: {
            scope: 'workspace',
            workspaceId: 'w1',
            query: 'pnpm build',
            includeProblems: true,
          },
        }),
      );
      expect(searched).toEqual({ records: [updated], problems: [] });

      const history = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 5,
          method: '@topos/plugin-memory.history',
          params: { scope: 'workspace', workspaceId: 'w1', id: created.id },
        }),
      ) as { readonly revisions: readonly unknown[]; readonly problems: readonly unknown[] };
      expect(history.revisions).toHaveLength(2);
      expect(history.problems).toEqual([]);

      const removed = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 6,
          method: '@topos/plugin-memory.remove',
          params: {
            scope: 'workspace',
            workspaceId: 'w1',
            id: created.id,
            expectedRevision: 2,
          },
        }),
      );
      expect(removed).toEqual({ removed: true });
    });
  });

  it('控制面隔离坏记录，列表、检索和健康记录编辑继续工作并返回问题明细', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const repository = createMemoryRepository({
        docs: host.process.docs,
        workspaceId: 'w1',
        userMemoryDir: host.process.layout.user(host.userId).memoryDir,
        workspaceMemoryDir: workspace.scope.paths.memory,
      });
      const healthy = await repository.create({
        id: 'healthy',
        scope: 'workspace',
        text: '健康关键词',
        source: 'user',
      });
      await host.process.docs.write(`${workspace.scope.paths.memory}/records/id-626164.json`, '{');

      const listed = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: '@topos/plugin-memory.list',
          params: { scope: 'workspace', workspaceId: 'w1', includeProblems: true },
        }),
      ) as { readonly records: readonly { id: string }[]; readonly problems: readonly unknown[] };
      expect(listed.records).toMatchObject([{ id: 'healthy' }]);
      expect(listed.problems).toHaveLength(1);

      const searched = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: '@topos/plugin-memory.search',
          params: {
            scope: 'workspace',
            workspaceId: 'w1',
            query: '健康关键词',
            includeProblems: true,
          },
        }),
      ) as { readonly records: readonly { id: string }[]; readonly problems: readonly unknown[] };
      expect(searched.records).toMatchObject([{ id: 'healthy' }]);
      expect(searched.problems).toHaveLength(1);

      const updated = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: '@topos/plugin-memory.update',
          params: {
            scope: 'workspace',
            workspaceId: 'w1',
            id: healthy.id,
            expectedRevision: healthy.revision,
            text: '健康记录仍可编辑',
          },
        }),
      );
      expect(updated).toMatchObject({ id: 'healthy', revision: 2 });
    });
  });

  it('update 必须携带修订号，过期修订会返回结构化冲突', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const created = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: '@topos/plugin-memory.create',
          params: { scope: 'user', workspaceId: 'w1', text: '偏好简洁输出' },
        }),
      ) as { id: string };

      const missingRevision = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-memory.update',
        params: { scope: 'user', workspaceId: 'w1', id: created.id, text: '偏好结构化输出' },
      });
      expect(missingRevision).toEqual({
        jsonrpc: '2.0',
        id: 2,
        error: expect.objectContaining({ data: expect.anything() }),
      });
      expect('error' in missingRevision ? missingRevision.error.data : null).toMatchObject({
        code: 'INVALID_PARAMS',
      });

      expect(
        resultOf(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 3,
            method: '@topos/plugin-memory.update',
            params: {
              scope: 'user',
              workspaceId: 'w1',
              id: created.id,
              expectedRevision: 1,
              text: '偏好结构化输出',
            },
          }),
        ),
      ).toMatchObject({ revision: 2 });

      const conflict = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: '@topos/plugin-memory.update',
        params: {
          scope: 'user',
          workspaceId: 'w1',
          id: created.id,
          expectedRevision: 1,
          text: '覆盖修改',
        },
      });
      expect(conflict).toEqual({
        jsonrpc: '2.0',
        id: 4,
        error: expect.objectContaining({ data: expect.anything() }),
      });
      expect('error' in conflict ? conflict.error.data : null).toMatchObject({
        code: 'MEMORY_REVISION_CONFLICT',
      });
    });
  });

  it('候选在接受前不改正式记忆，接受后才生成记录', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const repository = createMemoryRepository({
        docs: host.process.docs,
        workspaceId: 'w1',
        userMemoryDir: host.process.layout.user(host.userId).memoryDir,
        workspaceMemoryDir: workspace.scope.paths.memory,
      });
      const proposals = createMemoryProposalRepository({
        docs: host.process.docs,
        repository,
        dir: `${workspace.scope.paths.memory}/proposals`,
        newId: () => 'proposal-1',
      });
      await proposals.create({
        operation: 'add',
        suggested: { scope: 'workspace', text: '发布前运行完整测试' },
        reason: '用户确认的稳定规则',
        source: {
          sessionId: 's1',
          runId: 'r1',
          fromSeq: 2,
          toSeq: 5,
          promptVersion: 'memory-organizer/1',
        },
      });

      expect(await repository.list('workspace')).toEqual([]);
      const listed = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: '@topos/plugin-memory.proposals-list',
          params: { workspaceId: 'w1', status: 'pending' },
        }),
      ) as { readonly proposals: readonly { id: string }[]; readonly problems: readonly unknown[] };
      expect(listed.proposals.map((proposal) => proposal.id)).toEqual(['proposal-1']);
      expect(listed.problems).toEqual([]);

      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-memory.proposals-accept',
        params: { workspaceId: 'w1', id: 'proposal-1' },
      });
      expect(await repository.list('workspace')).toEqual([
        expect.objectContaining({ text: '发布前运行完整测试', source: 'organizer' }),
      ]);
    });
  });
});
