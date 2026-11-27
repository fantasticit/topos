import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { initialState, reduceApp, type AppState } from '@/app/composition/app-state.js';
import { appearanceSurfacePortOf } from '@/app/composition/appearance-surface-port.js';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance.js';
import { nativeSkinOf, type SkinManifest } from '@/shared/theme/skin.js';

const native = nativeSkinOf('native-rubber-hose')!;
const imported: SkinManifest = { ...native, origin: 'user', name: '既有自定义主题' };

describe('主题身份兼容', () => {
  it('目录与按 ID 选择使用同一份已导入主题，保留用户管理入口', async () => {
    let state: AppState = { ...initialState(), skins: [imported] };
    const port = appearanceSurfacePortOf(
      state,
      (action) => {
        state = reduceApp(state, action);
      },
      vi.fn(async () => undefined),
      vi.fn(),
      undefined,
      () => state,
    );
    const packs = (await port.tokens()).themePacks.filter((pack) => pack.id === imported.id);
    expect(packs).toEqual([imported]);
    await port.applyTheme({ themeId: imported.id });
    expect(state.skin).toBe(imported);
  });

  it('同 ID 用户主题不启用内置控件，切换内置后才启用，再返回时清除', () => {
    const state = initialState();
    const { rerender } = renderHook(({ skin }) => useWorkspaceAppearance({ ...state, skin }), {
      initialProps: { skin: imported },
    });
    expect(document.documentElement.dataset.controlStyle).toBeUndefined();
    expect(document.documentElement.dataset.nativeStyle).toBeUndefined();
    rerender({ skin: native });
    expect(document.documentElement.dataset.controlStyle).toBe('illustrated');
    rerender({ skin: imported });
    expect(document.documentElement.dataset.controlStyle).toBeUndefined();
    expect(document.documentElement.dataset.nativeStyle).toBeUndefined();
  });
});

it('自定义角色在回到默认配色时全部撤销，不残留上套皮肤', () => {
  const state = initialState();
  const { rerender } = renderHook(({ skin }) => useWorkspaceAppearance({ ...state, skin }), {
    initialProps: { skin: imported },
  });
  const root = document.documentElement;
  const roles = ['surface-subtle', 'text-primary', 'border-subtle', 'segmented-track', 'switch-on'];
  for (const name of roles) {
    expect(root.style.getPropertyValue(`--${name}`)).not.toBe('');
  }
  rerender({ skin: nativeSkinOf('native')! });
  for (const name of roles) {
    expect(root.style.getPropertyValue(`--${name}`)).toBe('');
  }
});
