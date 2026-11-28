import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance';
import { initialState } from '@/app/composition/app-state';
import { setBackgroundContribution } from '@/shared/theme/background-contribution';
import { applyAppearance } from '@/shared/theme/appearance';

afterEach(() => {
  cleanup();
  setBackgroundContribution(document.documentElement, null);
});
it('媒体贡献的生效壁纸同步到组件库及隔离页面意图，取消后恢复无壁纸', async () => {
  const state = initialState();
  setBackgroundContribution(document.documentElement, { visibility: 100 });
  const { result } = renderHook(() => useWorkspaceAppearance(state));
  await waitFor(() => expect(result.current.wallpaper).toBe(true));
  act(() => {
    setBackgroundContribution(document.documentElement, null);
    applyAppearance(document.documentElement, state, state.scheme);
  });
  await waitFor(() => expect(result.current.wallpaper).toBe(false));
});
