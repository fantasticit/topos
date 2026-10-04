import { act, renderHook, waitFor } from '@testing-library/react';
import { useReducer } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { useCatalogInvalidation } from '@/app/composition/use-catalog-invalidation.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeOf(call: ReturnType<typeof vi.fn>): HostBridge {
  return {
    call,
    attach: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
    close: vi.fn(),
    closed: Promise.resolve(),
  };
}

describe('插件资产目录失效 Wire', () => {
  it.each(['user-skills', 'assets'])('收到兼容主题 %s 后真实重读当前工作区资产', async (change) => {
    const call = vi.fn(async (method: string) =>
      method === 'expert.list' ? [{ name: 'fresh', source: 'workspace' }] : ['fresh-flow'],
    );
    const bridge = bridgeOf(call);
    const { result } = renderHook(() => {
      const [state, dispatch] = useReducer(reduceLive, emptyLive());
      useCatalogInvalidation(bridge, 'w1', state.catalogRevision, dispatch);
      return { state, dispatch };
    });

    act(() => {
      result.current.dispatch({
        type: 'envelope',
        envelope: { type: 'catalog', change } as AgentEnvelope,
      });
    });

    await waitFor(() => expect(result.current.state.experts[0]?.name).toBe('fresh'));
    expect(call).toHaveBeenCalledWith('expert.list', { workspaceId: 'w1' });
    expect(call).toHaveBeenCalledWith('workflow.list', { workspaceId: 'w1' });
    expect(result.current.state.workflows).toEqual(['fresh-flow']);
  });
});
