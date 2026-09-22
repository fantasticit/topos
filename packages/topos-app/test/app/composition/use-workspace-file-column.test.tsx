import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState, type AppState } from '@/app/composition/app-state.js';
import { useWorkspaceFileColumn } from '@/app/composition/use-workspace-file-column.js';
import type { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';

afterEach(cleanup);

const state = {
  ...initialState(),
  route: 'transcript' as const,
  workspaceId: 'w1',
  currentSessionId: 's1',
};

function view() {
  return {
    visiblePreview: null,
    visiblePage: null,
    dismissPagePreview: vi.fn(),
    setTranscriptPreview: vi.fn(),
  } as unknown as ReturnType<typeof useWorkspaceNavigation>;
}

describe('工作区文件栏的预览列状态', () => {
  it('新开文件栏让现有预览让位，切会话后保持关闭', () => {
    const navigation = view();
    const { result, rerender } = renderHook(
      ({ nextState }: { nextState: AppState }) =>
        useWorkspaceFileColumn(nextState, undefined, navigation),
      { initialProps: { nextState: state } },
    );

    act(() => result.current.toggle());
    expect(result.current.files?.workspaceId).toBe('w1');
    expect(navigation.dismissPagePreview).toHaveBeenCalledOnce();
    expect(navigation.setTranscriptPreview).toHaveBeenCalledWith(null);

    rerender({ nextState: { ...state, currentSessionId: 's2' } });
    expect(result.current.files).toBeUndefined();
    rerender({ nextState: state });
    expect(result.current.files).toBeUndefined();
  });

  it('从对话打开其他预览时释放文件栏', () => {
    const navigation = view();
    const { result, rerender } = renderHook(
      ({ nextView }: { nextView: ReturnType<typeof useWorkspaceNavigation> }) =>
        useWorkspaceFileColumn(state, undefined, nextView),
      { initialProps: { nextView: navigation } },
    );
    act(() => result.current.toggle());
    expect(result.current.files).toBeDefined();

    rerender({
      nextView: {
        ...navigation,
        visiblePage: { url: 'http://127.0.0.1:3000' },
      } as typeof navigation,
    });
    expect(result.current.files).toBeDefined();

    rerender({ nextView: { ...navigation, visiblePreview: { id: 'a1' } } as typeof navigation });
    expect(result.current.files).toBeUndefined();
  });
});
