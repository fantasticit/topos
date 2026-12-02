import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider, theme } from 'antd';
import { useContext, useReducer, type ReactNode } from 'react';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import {
  useWorkspaceAppearance,
  appearanceSnapshotOf,
} from '@/app/composition/use-workspace-appearance.js';
import { BackgroundMedia } from '@/features/preferences/ui/BackgroundMedia.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { surfaceOf, designRolesOf } from '@/shared/theme/theme.js';
import { wallpaperVisibilityLimit } from '@topos/ui/shared/theme/wallpaper-contrast.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { setBackgroundContribution } from '@/shared/theme/background-contribution.js';

const root = document.documentElement;
afterEach(() => {
  cleanup();
  setBackgroundContribution(root, null);
  root.removeAttribute('style');
  vi.unstubAllGlobals();
});

it('系统偏好覆盖遗留配色，媒体挂载后默认色板、antd 与选中态仍跟随实时有效配色', () => {
  const media = new EventTarget() as EventTarget & { matches: boolean };
  media.matches = true;
  vi.stubGlobal('matchMedia', (query: string) =>
    query === '(prefers-color-scheme: dark)'
      ? media
      : { ...media, matches: false, addEventListener() {}, removeEventListener() {} },
  );
  function Wrapper({ children }: { children: ReactNode }) {
    const [state, dispatch] = useReducer(reduceApp, undefined, () =>
      reduceApp(initialState(), {
        type: 'hydrate-appearance',
        skins: [],
        appearance: { schemePreference: 'system', scheme: 'light' },
      }),
    );
    const { surface, wallpaper } = useWorkspaceAppearance(state, dispatch);
    return (
      <ConfigProvider theme={antdTheme(state.scheme, state.typeSize, wallpaper, surface)}>
        <BackgroundMedia
          resource={{
            id: 'media',
            kind: 'image',
            playback: 'static',
            visibility: 100,
            blur: 0,
            src: 'data:image/png;base64,iVBORw==',
          }}
          appearance={appearanceSnapshotOf(state)}
          onError={() => undefined}
        />
        <SettingsShell
          open
          tab="user"
          nav={[
            {
              id: 'support',
              title: '设置',
              items: [{ key: 'user', title: '通用', description: '' }],
            },
          ]}
          pages={[]}
          retained={null}
          renderPage={() => null}
          onPick={() => undefined}
          onClose={() => undefined}
        />
        {children}
      </ConfigProvider>
    );
  }
  const { result } = renderHook(() => useContext(ConfigProvider.ConfigContext), {
    wrapper: Wrapper,
  });
  for (const scheme of ['dark', 'light', 'dark'] as const) {
    act(() => {
      media.matches = scheme === 'dark';
      media.dispatchEvent(new Event('change'));
    });
    expect(root.dataset.scheme).toBe(scheme);
    const selected = document.querySelector('[data-settings-pane="user"]');
    expect(selected?.getAttribute('aria-current')).toBe('page');
    expect(selected?.getAttribute('data-active')).toBe('true');
    expect(root.dataset.themeSource).toBe('system');
    expect(root.dataset.backgroundContribution).toBe('on');
    expect(Number(root.style.getPropertyValue('--background-visibility'))).toBe(
      wallpaperVisibilityLimit(scheme) / 100,
    );
    expect(result.current.theme?.algorithm).toBe(
      scheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    );
    expect(result.current.theme?.token?.colorBgContainer).toBe(surfaceOf(scheme).card);
    expect(result.current.theme?.components?.Menu?.itemSelectedBg).toBe(
      designRolesOf(scheme)['sidebar-active-bg'],
    );
    // 默认色板由根节点的配色属性选择，不得被媒体分支写入的皮肤通道覆盖。
    for (const name of ['card', 'foreground', 'sidebar-active-bg', 'text-primary']) {
      expect(root.style.getPropertyValue(`--${name}`)).toBe('');
    }
  }
});

it('跨配色皮肤保留媒体身份，但不把另一配色的通道和遮罩带入当前界面', () => {
  const skin = {
    ...DEFAULT_APPEARANCE.skin,
    id: 'imported',
    origin: 'user' as const,
    hero: 'data:image/png;base64,iVBORw==',
    heroComposition: { maskColor: '#FFFFFF', maskOpacity: 0 },
  };
  const { result } = renderHook(() =>
    useWorkspaceAppearance({ ...initialState(), skin, scheme: 'dark', schemePreference: 'dark' }),
  );
  expect(result.current.surface).toEqual(surfaceOf('dark'));
  expect(root.dataset.scheme).toBe('dark');
  expect(root.dataset.skin).toBe(skin.id);
  expect(root.dataset.bgImage).toBe('on');
  expect(root.style.getPropertyValue('--card')).toBe('');
  expect(root.style.getPropertyValue('--bg-mask')).toBe('');
});
