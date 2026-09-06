import { describe, expect, it, vi } from 'vitest';

import { readMemoryHistory, readMemorySnapshot } from '@/features/memory/data/memory-commands.js';
import { memoryProposalSummaryOf } from '@/features/memory/model/memory-proposal-summary.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('记忆读取命令', () => {
  it('标签单独更新仍按更新候选呈现，不会退化成删除候选', () => {
    const summary = memoryProposalSummaryOf({
      id: 'proposal-1',
      operation: 'update',
      reason: '补充标签',
      status: 'pending',
      target: { id: 'memory-1', scope: 'workspace', expectedRevision: 2 },
      suggested: { tags: ['构建', '稳定'] },
    });

    expect(summary).toMatchObject({ operation: 'update', targetId: 'memory-1' });
    expect(summary.tags).toEqual(['构建', '稳定']);
  });

  it('用户级读取尚未完成时，工作区结果链已接入同一次等待', async () => {
    let resolveUser: ((value: unknown) => void) | undefined;
    const userReply = new Promise<unknown>((resolve) => {
      resolveUser = resolve;
    });
    let workspaceObserved = false;
    const workspaceChain = {
      then(onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        workspaceObserved = true;
        return Promise.resolve({ records: [], problems: [] }).then(onFulfilled, onRejected);
      },
    } as Promise<unknown>;
    const workspaceReply = {
      then(onFulfilled?: (value: unknown) => unknown) {
        onFulfilled?.({ records: [], problems: [] });
        return workspaceChain;
      },
    } as Promise<unknown>;
    const bridge = {
      call: vi
        .fn<HostBridge['call']>()
        .mockReturnValueOnce(userReply)
        .mockReturnValueOnce(workspaceReply)
        .mockResolvedValueOnce({ proposals: [], problems: [] })
        .mockResolvedValueOnce({ memoryProposals: false }),
    } as unknown as HostBridge;

    const loading = readMemorySnapshot(bridge, 'ws-a');
    await Promise.resolve();
    await Promise.resolve();

    expect(workspaceObserved).toBe(true);
    resolveUser?.({ records: [], problems: [] });
    await expect(loading).resolves.toEqual({
      user: [],
      workspace: [],
      recordProblems: [],
      proposals: [],
      proposalProblems: [],
      proposalFormationEnabled: false,
    });
  });

  it('候选坏文档问题与健康候选同时进入快照，不让整个审核列表失败', async () => {
    const bridge = {
      call: vi.fn<HostBridge['call']>(async (method) => {
        if (method === 'memory.list') {
          return { records: [], problems: [] };
        }
        if (method === 'memory.proposals.list') {
          return {
            proposals: [{ id: 'healthy', operation: 'add', reason: '理由', status: 'pending' }],
            problems: [{ key: 'bad.json', code: 'corrupt-record', message: '候选损坏' }],
          };
        }
        return { memoryProposals: false };
      }),
    } as unknown as HostBridge;

    await expect(readMemorySnapshot(bridge, 'ws-a')).resolves.toMatchObject({
      proposals: [{ id: 'healthy' }],
      proposalProblems: [{ key: 'bad.json', code: 'corrupt-record' }],
    });
  });

  it('坏记忆文档与健康记录同时进入快照，不让记忆中心整体失败', async () => {
    const healthy = {
      id: 'healthy',
      revision: 1,
      scope: 'user',
      recall: 'relevant',
      text: '健康记录',
      tags: [],
      source: 'user',
      createdAt: 1,
      updatedAt: 1,
    };
    const bridge = {
      call: vi.fn<HostBridge['call']>(async (method) => {
        if (method === 'memory.list') {
          return {
            records: [healthy],
            problems: [
              {
                scope: 'user',
                key: 'records/id-626164.json',
                code: 'corrupt-record',
                message: '记录损坏',
              },
            ],
          };
        }
        if (method === 'memory.proposals.list') {
          return { proposals: [], problems: [] };
        }
        return { memoryProposals: false };
      }),
    } as unknown as HostBridge;

    await expect(readMemorySnapshot(bridge, '')).resolves.toMatchObject({
      user: [{ id: 'healthy' }],
      recordProblems: [{ key: 'records/id-626164.json', code: 'corrupt-record' }],
    });
  });

  it('修订历史保留健康修订并返回坏文档问题', async () => {
    const bridge = {
      call: vi.fn<HostBridge['call']>(async () => ({
        revisions: [
          {
            operation: 'add',
            record: {
              id: 'memory-1',
              revision: 1,
              scope: 'workspace',
              recall: 'relevant',
              text: '健康修订',
              tags: [],
              source: 'user',
              createdAt: 1,
              updatedAt: 1,
            },
            at: 1,
          },
        ],
        problems: [
          {
            scope: 'workspace',
            key: '2.json',
            code: 'corrupt-record',
            message: '修订损坏',
          },
        ],
      })),
    } as unknown as HostBridge;

    await expect(
      readMemoryHistory(bridge, 'ws-a', { id: 'memory-1', scope: 'workspace' }),
    ).resolves.toMatchObject({
      revisions: [{ operation: 'add' }],
      problems: [{ key: '2.json', code: 'corrupt-record' }],
    });
  });
});
