import { readTeamBoard } from '@/features/conversation/data/activity/board-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { describe, expect, it, vi } from 'vitest';

describe('团队黑板 control 所有权', () => {
  it('从插件目录发现声明该操作的 owner，不在 App 固定官方包名', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.team-owner', controls: ['team.blackboard.read'] }];
      }
      return { version: 1, nextSeq: 0, entries: [] };
    });
    const bridge = { call } as unknown as HostBridge;

    await expect(readTeamBoard(bridge, { team: 'alpha' })).resolves.toEqual({
      cursor: {},
      topics: [],
      entries: [],
    });
    expect(call).toHaveBeenNthCalledWith(1, 'plugin.list');
    expect(call).toHaveBeenNthCalledWith(2, 'plugin.call', {
      pluginId: 'fixture.team-owner',
      method: 'team.blackboard.read',
      params: { team: 'alpha' },
    });
  });
});
