import { describe, expect, it, vi } from 'vitest';

import { conversationTaskHandlerOf } from '@/app/composition/app-flows.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeOf() {
  const call = vi.fn(async (method: string) =>
    method === 'session.create'
      ? { sessionId: 'session-new', workspaceId: 'workspace-one', phase: 'idle' }
      : {},
  );
  return {
    bridge: {
      call,
      attach: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
      close: vi.fn(),
      closed: new Promise<void>(() => undefined),
    } satisfies HostBridge,
    call,
  };
}

describe('插件界面创建新任务', () => {
  it('不带召唤对象时新建会话并把插件提示词预置到新会话输入框', async () => {
    const fixture = bridgeOf();
    const dispatch = vi.fn();
    const dispatchLive = vi.fn();
    const handler = conversationTaskHandlerOf({
      bridge: fixture.bridge,
      workspaceId: 'workspace-one',
      workspaces: [{ id: 'workspace-one', name: '工作区' }],
      dispatch,
      dispatchLive,
      onSummon: undefined,
    });

    handler?.(undefined, '@skill{research}');

    await vi.waitFor(() => {
      expect(dispatch).toHaveBeenCalledWith({
        type: 'compose-prompt',
        text: '@skill{research}',
      });
    });
    expect(fixture.call.mock.calls.slice(0, 2)).toEqual([
      ['workspace.select', { workspaceId: 'workspace-one' }],
      ['session.create', { workspaceId: 'workspace-one' }],
    ]);
  });
});
