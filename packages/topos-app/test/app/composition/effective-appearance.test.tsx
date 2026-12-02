import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { useContext } from 'react';
import { AppProviders } from '@/app/composition/AppProviders.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { appearanceSurfacePortOf } from '@/app/composition/appearance-surface-port.js';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { applyAppearance } from '@/shared/theme/appearance.js';
import { connectNativeMaterial } from '@/platform/desktop/native-material.js';

afterEach(() => vi.unstubAllGlobals());

describe('有效配色贯穿所有绘制层', () => {
  it.each([
    ['light', 'dark', 'dark'],
    ['dark', 'light', 'light'],
    ['light', 'system', 'light'],
    ['dark', 'system', 'dark'],
  ] as const)(
    '系统 %s、偏好 %s：根节点、antd 与原生桥一致',
    async (system, preference, effective) => {
      let state = reduceApp(initialState(), { type: 'system-scheme', scheme: system });
      state = reduceApp(state, { type: 'scheme-preference', preference });
      const invoke = vi.fn(async () => true);
      vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
      const disconnect = connectNativeMaterial(window);
      const { result, unmount, rerender } = renderHook(
        () => useContext(ConfigProvider.ConfigContext),
        {
          wrapper: function AppearanceWrapper({ children }) {
            const { wallpaper, surface } = useWorkspaceAppearance(state);
            return (
              <AppProviders
                scheme={state.scheme}
                typeSize={state.typeSize}
                wallpaper={wallpaper}
                surface={surface}
                bridge={undefined}
                workspaceService={undefined}
                avatars={new Map()}
              >
                {children}
              </AppProviders>
            );
          },
        },
      );
      const root = document.documentElement;
      expect(root.dataset.scheme).toBe(effective);
      expect(result.current.button?.autoInsertSpace).toBe(false);
      expect(root.dataset.theme).toBe(effective);
      expect(root.style.colorScheme).toBe(effective);
      expect(result.current.theme?.algorithm).toBe(
        effective === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
      );
      await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('set_window_theme', {
          source: preference === 'system' ? 'system' : effective,
        }),
      );
      state = reduceApp(state, {
        type: 'system-scheme',
        scheme: system === 'light' ? 'dark' : 'light',
      });
      rerender();
      const changed = preference === 'system' ? state.systemScheme : effective;
      expect(root.dataset.scheme).toBe(changed);
      expect(result.current.theme?.algorithm).toBe(
        changed === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
      );
      unmount();
      disconnect();
    },
  );

  it.each(['preview', 'clear'] as const)(
    '旧设置会话 %s 时采用当前配色，不覆盖新提交的偏好',
    async (operation) => {
      let state = reduceApp(initialState(), { type: 'scheme', scheme: 'light' });
      const port = appearanceSurfacePortOf(
        state,
        (action) => {
          state = reduceApp(state, action);
        },
        async () => undefined,
        (appearance, scheme, preference) => {
          applyAppearance(document.documentElement, appearance, scheme, preference);
        },
        undefined,
        () => state,
      );
      await port.applyTheme({ schemePreference: 'dark' });
      if (operation === 'preview') {
        await port.previewThemePack({ ...state.skin });
      } else {
        await port.clearPreview();
      }
      expect(document.documentElement.dataset.scheme).toBe(state.scheme);
      expect(antdTheme(state.scheme).algorithm).toBe(theme.darkAlgorithm);
    },
  );
});
