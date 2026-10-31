import { describe, expect, it, vi } from 'vitest';

import {
  createMemory,
  readMemoryHistory,
  readMemorySnapshot,
  removeMemory,
  reviewMemoryProposal,
  updateMemory,
} from '@/surface/data/memory-commands.js';
import type { MemoryControl } from '@/surface/data/memory-commands.js';
import { memoryProposalSummaryOf } from '@/surface/model/memory-proposal-summary.js';

type ControlCall = MemoryControl['call'];

/** 假的 surface control 通道：真实环境里它是 surface client 的 `callControl`。 */
function memoryControl(
  run: (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown> | unknown,
): MemoryControl {
  return { call: vi.fn<ControlCall>(async (method, params) => run(method, params)) };
}

describe('记忆读取命令', () => {
  it('十次记忆操作只经本插件 control 通道，按先后发出', async () => {
    const record = {
      id: 'memory-1',
      revision: 1,
      scope: 'workspace',
      recall: 'relevant',
      text: '稳定记忆',
      tags: [],
      source: 'user',
      createdAt: 1,
      updatedAt: 1,
    } as const;
    const call = vi.fn<ControlCall>(async (method) => {
      if (method === 'memory.list') {
        return { records: [record], problems: [] };
      }
      if (method === 'memory.proposals.list') {
        return { proposals: [], problems: [] };
      }
      if (method === 'memory.settings.get') {
        return { proposalFormation: false, proposalFormationBlockedReason: null };
      }
      if (method === 'memory.history') {
        return { revisions: [], problems: [] };
      }
      if (method === 'memory.remove') {
        return { removed: true };
      }
      return record;
    });
    const control: MemoryControl = { call };

    await readMemorySnapshot(control, 'ws-a');
    await createMemory(control, 'ws-a', {
      scope: 'workspace',
      recall: 'relevant',
      text: '新记忆',
      tags: [],
    });
    await updateMemory(control, 'ws-a', record);
    await removeMemory(control, 'ws-a', record);
    await readMemoryHistory(control, 'ws-a', record);
    await reviewMemoryProposal(control, 'ws-a', 'proposal-1', 'accept');
    await reviewMemoryProposal(control, 'ws-a', 'proposal-2', 'reject');

    expect(call.mock.calls.map(([method]) => method)).toEqual([
      'memory.list',
      'memory.list',
      'memory.proposals.list',
      'memory.settings.get',
      'memory.create',
      'memory.update',
      'memory.remove',
      'memory.history',
      'memory.proposals.accept',
      'memory.proposals.reject',
    ]);
  });

  it('候选设置只经 owner control 读写；control 失败时原样报给调用方，不回退旧 RPC', async () => {
    const call = vi.fn<ControlCall>(async (method) => {
      if (method === 'memory.settings.update') {
        return { proposalFormation: true, proposalFormationBlockedReason: null };
      }
      throw new Error(`不应调用路由：${method}`);
    });

    const { setMemoryProposalFormation } = await import('@/surface/data/memory-commands.js');
    await setMemoryProposalFormation({ call }, true);

    expect(call).toHaveBeenLastCalledWith('memory.settings.update', { proposalFormation: true });
    expect(call).not.toHaveBeenCalledWith('desktop.remember-memory-proposals', expect.anything());

    const unavailable = vi.fn<ControlCall>(async () => {
      throw new Error('提供该操作的插件当前不可用');
    });
    await expect(setMemoryProposalFormation({ call: unavailable }, false)).rejects.toThrow(
      '提供该操作的插件当前不可用',
    );
    expect(unavailable).toHaveBeenCalledTimes(1);
  });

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
    let workspaceRequested = false;
    const control = memoryControl((method, params) => {
      if (method === 'memory.list' && params?.scope === 'user') {
        return userReply;
      }
      if (method === 'memory.list') {
        workspaceRequested = true;
        return { records: [], problems: [] };
      }
      if (method === 'memory.proposals.list') {
        return { proposals: [], problems: [] };
      }
      return { proposalFormation: false, proposalFormationBlockedReason: null };
    });

    const loading = readMemorySnapshot(control, 'ws-a');
    await vi.waitFor(() => {
      expect(workspaceRequested).toBe(true);
    });
    resolveUser?.({ records: [], problems: [] });
    await expect(loading).resolves.toEqual({
      user: [],
      workspace: [],
      recordProblems: [],
      proposals: [],
      proposalProblems: [],
      proposalFormationEnabled: false,
      proposalFormationBlockedReason: null,
    });
  });

  it('候选坏文档问题与健康候选同时进入快照，不让整个审核列表失败', async () => {
    const control = memoryControl(async (method) => {
      if (method === 'memory.list') {
        return { records: [], problems: [] };
      }
      if (method === 'memory.proposals.list') {
        return {
          proposals: [{ id: 'healthy', operation: 'add', reason: '理由', status: 'pending' }],
          problems: [{ key: 'bad.json', code: 'corrupt-record', message: '候选损坏' }],
        };
      }
      return { proposalFormation: false, proposalFormationBlockedReason: null };
    });

    await expect(readMemorySnapshot(control, 'ws-a')).resolves.toMatchObject({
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
    const control = memoryControl(async (method) => {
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
      return { proposalFormation: false, proposalFormationBlockedReason: null };
    });

    await expect(readMemorySnapshot(control, '')).resolves.toMatchObject({
      user: [{ id: 'healthy' }],
      recordProblems: [{ key: 'records/id-626164.json', code: 'corrupt-record' }],
    });
  });

  it('修订历史保留健康修订并返回坏文档问题', async () => {
    const control = memoryControl(async () => ({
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
    }));

    await expect(
      readMemoryHistory(control, 'ws-a', { id: 'memory-1', scope: 'workspace' }),
    ).resolves.toMatchObject({
      revisions: [{ operation: 'add' }],
      problems: [{ key: '2.json', code: 'corrupt-record' }],
    });
  });
});
