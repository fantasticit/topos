import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCatalogInvalidation } from '@/app/composition/use-catalog-invalidation.js';
afterEach(cleanup);
it('目录失效重读真实会话清单，使已有任务获得执行者来源', async () => {
  const dispatch = vi.fn();
  const bridge = {
    call: vi.fn(async (method: string) =>
      method === 'session.list-all'
        ? [
            {
              sessionId: 's1',
              workspaceId: 'w1',
              phase: 'idle',
              presentation: { executorIcon: 'data:image/png;base64,AA==' },
            },
          ]
        : [],
    ),
  };
  renderHook(() => useCatalogInvalidation(bridge as never, 'w1', 1, dispatch));
  await waitFor(() =>
    expect(
      dispatch.mock.calls.some(
        ([action]) =>
          action.sessions?.[0]?.presentation?.executorIcon === 'data:image/png;base64,AA==',
      ),
    ).toBe(true),
  );
});
