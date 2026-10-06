import { describe, expect, it, vi } from 'vitest';

import {
  createMemory,
  readMemoryHistory,
  readMemorySnapshot,
  removeMemory,
  reviewMemoryProposal,
  updateMemory,
} from '@/features/memory/data/memory-commands.js';
import { memoryProposalSummaryOf } from '@/features/memory/model/memory-proposal-summary.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const MEMORY_CONTROLS = [
  'memory.list',
  'memory.create',
  'memory.update',
  'memory.remove',
  'memory.history',
  'memory.proposals.list',
  'memory.proposals.accept',
  'memory.proposals.reject',
  'memory.settings.get',
  'memory.settings.update',
] as const;

function memoryBridge(
  run: (method: string, params?: Record<string, unknown>) => Promise<unknown> | unknown,
): HostBridge {
  return {
    call: vi.fn<HostBridge['call']>(async (method, params) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.memory', controls: MEMORY_CONTROLS }];
      }
      if (method === 'plugin.call') {
        return run(String(params?.method), params?.params as Record<string, unknown> | undefined);
      }
      return run(method, params);
    }),
  } as unknown as HostBridge;
}

describe('记忆读取命令', () => {
  it('十次记忆操作只经通用 plugin.call，并共用一次目录快照', async () => {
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
    const call = vi.fn<HostBridge['call']>(async (method, params) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.memory', controls: MEMORY_CONTROLS }];
      }
      if (method !== 'plugin.call') {
        throw new Error(`不应调用专用路由：${method}`);
      }
      const control = params?.method;
      if (control === 'memory.list') {
        return { records: [record], problems: [] };
      }
      if (control === 'memory.proposals.list') {
        return { proposals: [], problems: [] };
      }
      if (control === 'memory.settings.get') {
        return { proposalFormation: false };
      }
      if (control === 'memory.history') {
        return { revisions: [], problems: [] };
      }
      if (control === 'memory.remove') {
        return { removed: true };
      }
      return record;
    });
    const bridge = { call } as unknown as HostBridge;

    await readMemorySnapshot(bridge, 'ws-a');
    await createMemory(bridge, 'ws-a', {
      scope: 'workspace',
      recall: 'relevant',
      text: '新记忆',
      tags: [],
    });
    await updateMemory(bridge, 'ws-a', record);
    await removeMemory(bridge, 'ws-a', record);
    await readMemoryHistory(bridge, 'ws-a', record);
    await reviewMemoryProposal(bridge, 'ws-a', 'proposal-1', 'accept');
    await reviewMemoryProposal(bridge, 'ws-a', 'proposal-2', 'reject');

    expect(call.mock.calls.filter(([method]) => method === 'plugin.list')).toHaveLength(1);
    expect(
      call.mock.calls
        .filter(([method]) => method === 'plugin.call')
        .map(([, params]) => params?.method),
    ).toEqual([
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

  it('候选设置只经 owner control 读写，owner 不可用时不回退旧 RPC', async () => {
    const call = vi.fn<HostBridge['call']>(async (method, params) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.memory', controls: MEMORY_CONTROLS }];
      }
      if (method === 'plugin.call' && params?.method === 'memory.settings.update') {
        return { proposalFormation: true };
      }
      throw new Error(`不应调用路由：${method}`);
    });
    const bridge = { call } as unknown as HostBridge;

    const { setMemoryProposalFormation } =
      await import('@/features/memory/data/memory-commands.js');
    await setMemoryProposalFormation(bridge, true);

    expect(call).toHaveBeenLastCalledWith('plugin.call', {
      pluginId: 'fixture.memory',
      method: 'memory.settings.update',
      params: { proposalFormation: true },
    });
    expect(call).not.toHaveBeenCalledWith('desktop.remember-memory-proposals', expect.anything());

    const unavailable = {
      call: vi.fn<HostBridge['call']>(async (method) =>
        method === 'plugin.list' ? [{ id: 'fixture.memory', controls: ['memory.list'] }] : null,
      ),
    } as unknown as HostBridge;
    await expect(setMemoryProposalFormation(unavailable, false)).rejects.toThrow(
      '提供该操作的插件当前不可用',
    );
    expect(unavailable.call).toHaveBeenCalledTimes(1);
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
    const bridge = memoryBridge((method, params) => {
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
      return { proposalFormation: false };
    });

    const loading = readMemorySnapshot(bridge, 'ws-a');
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
    });
  });

  it('候选坏文档问题与健康候选同时进入快照，不让整个审核列表失败', async () => {
    const bridge = memoryBridge(async (method) => {
      if (method === 'memory.list') {
        return { records: [], problems: [] };
      }
      if (method === 'memory.proposals.list') {
        return {
          proposals: [{ id: 'healthy', operation: 'add', reason: '理由', status: 'pending' }],
          problems: [{ key: 'bad.json', code: 'corrupt-record', message: '候选损坏' }],
        };
      }
      return { proposalFormation: false };
    });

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
    const bridge = memoryBridge(async (method) => {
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
      return { proposalFormation: false };
    });

    await expect(readMemorySnapshot(bridge, '')).resolves.toMatchObject({
      user: [{ id: 'healthy' }],
      recordProblems: [{ key: 'records/id-626164.json', code: 'corrupt-record' }],
    });
  });

  it('修订历史保留健康修订并返回坏文档问题', async () => {
    const bridge = memoryBridge(async () => ({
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
      readMemoryHistory(bridge, 'ws-a', { id: 'memory-1', scope: 'workspace' }),
    ).resolves.toMatchObject({
      revisions: [{ operation: 'add' }],
      problems: [{ key: '2.json', code: 'corrupt-record' }],
    });
  });
});
