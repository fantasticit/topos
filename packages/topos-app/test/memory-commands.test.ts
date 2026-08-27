import { describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '@/host-bridge.js';
import { memoryProposalSummaryOf, readMemorySnapshot } from '@/memory-commands.js';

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
        return Promise.resolve([]).then(onFulfilled, onRejected);
      },
    } as Promise<unknown>;
    const workspaceReply = {
      then(onFulfilled?: (value: unknown) => unknown) {
        onFulfilled?.([]);
        return workspaceChain;
      },
    } as Promise<unknown>;
    const bridge = {
      call: vi
        .fn<HostBridge['call']>()
        .mockReturnValueOnce(userReply)
        .mockReturnValueOnce(workspaceReply)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce({ memoryProposals: false }),
    } as unknown as HostBridge;

    const loading = readMemorySnapshot(bridge, 'ws-a');
    await Promise.resolve();
    await Promise.resolve();

    expect(workspaceObserved).toBe(true);
    resolveUser?.([]);
    await expect(loading).resolves.toEqual({
      user: [],
      workspace: [],
      proposals: [],
      proposalFormationEnabled: false,
    });
  });
});
