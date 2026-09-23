import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState, type AppState } from '@/app/composition/app-state.js';
import { useWorkspaceFileColumn } from '@/app/composition/use-workspace-file-column.js';

afterEach(cleanup);

const state = {
  ...initialState(),
  route: 'transcript' as const,
  workspaceId: 'w1',
  currentSessionId: 's1',
};

describe('工作区文件栏的预览列状态', () => {
  it('新开文件栏保留其他检查器标签，切会话后保持关闭', () => {
    const { result, rerender } = renderHook(
      ({ nextState }: { nextState: AppState }) => useWorkspaceFileColumn(nextState, undefined),
      { initialProps: { nextState: state } },
    );

    act(() => result.current.toggle());
    expect(result.current.files?.workspaceId).toBe('w1');
    rerender({ nextState: { ...state, currentSessionId: 's2' } });
    expect(result.current.files).toBeUndefined();
    rerender({ nextState: state });
    expect(result.current.files).toBeUndefined();
  });
});
