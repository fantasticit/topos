/**
 * P1-d：提交档位从输入框一路带到 `session.submit` 的 `permission`，接管重发带同一档。
 *
 * 守住的不变量：引擎提交带用户选的档、不改写 `sandboxMode`；没有引擎选择的提交请求里根本
 * 没有 `permission` 这一格（主模型那一路与今天逐字相同）。
 */
import { describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { sendLive, submitErrorOf } from '@/app/composition/app-flows.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeWith(call: HostBridge['call']): HostBridge {
  return {
    call,
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}

const SELECTION = { kind: 'profile', profileId: 'p' } as const;
const state = { ...initialState(), workspaceId: 'w', currentSessionId: 's' };
const workspaces = [{ id: 'w', name: '示例工作区' }] as never;

function submitted(call: ReturnType<typeof vi.fn>) {
  return call.mock.calls
    .filter(([method]) => method === 'session.submit')
    .map(([, params]) => params);
}

describe('提交档位进入 session.submit', () => {
  it('带了档位就原样发出，沙箱档不受影响', async () => {
    const call = vi.fn(async () => ({}));
    await sendLive(
      bridgeWith(call),
      state,
      workspaces,
      {
        workspaceId: 'w',
        sandboxMode: 'read-only',
        text: '示例',
        modelSelection: SELECTION,
        permission: 'native-auto',
      },
      () => undefined,
      () => undefined,
    );
    expect(submitted(call)).toEqual([
      expect.objectContaining({ sandboxMode: 'read-only', permission: 'native-auto' }),
    ]);
  });

  it('没有档位时请求里没有这一格', async () => {
    const call = vi.fn(async () => ({}));
    await sendLive(
      bridgeWith(call),
      state,
      workspaces,
      { workspaceId: 'w', sandboxMode: 'workspace-write', text: '示例' },
      () => undefined,
      () => undefined,
    );
    expect(submitted(call).map((params) => Object.hasOwn(params as object, 'permission'))).toEqual([
      false,
    ]);
  });

  it('接管重发带上次提交的同一档', async () => {
    const live = reduceLive(emptyLive(), {
      type: 'local-user',
      sessionId: 's',
      text: '示例',
      modelSelection: SELECTION,
      permission: 'ask-outside',
    });
    const call = vi.fn(async () => ({}));
    submitErrorOf({
      live: { ...live, lastError: '占用', lastErrorCode: 'X', lastErrorSessionId: 's' },
      bridge: bridgeWith(call),
      sessionId: 's',
      sandboxMode: 'read-only',
      dispatchLive: () => undefined,
    }).onTakeover?.();
    await vi.waitFor(() => {
      expect(submitted(call)).toEqual([expect.objectContaining({ permission: 'ask-outside' })]);
    });
  });
});
