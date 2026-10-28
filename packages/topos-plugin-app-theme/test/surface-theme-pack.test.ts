import { describe, expect, it } from 'vitest';

import {
  hasWallpaper,
  installedThemePack,
  overlayOf,
  previewStyleOf,
  removedThemePack,
  themePackWithOverlay,
  themePackWithoutOverlay,
} from '@/surface/theme-pack.js';

const pack = {
  schemaVersion: 1,
  id: 'wallpaper',
  name: '壁纸',
  origin: 'user',
  appearance: 'dark',
  hero: 'data:image/png;base64,AA',
  colors: { accent: '#336699', secondary: '#557799', surface: '#101820', text: '#F0F4F8' },
  heroComposition: { focusX: 0.2, safeArea: 'left', maskOpacity: 0.7 },
} as const;

describe('surface 主题包操作', () => {
  const snapshot = {
    translucencyAvailable: true,
    appearance: {
      scheme: 'dark' as const,
      font: 'Sans',
      typeSize: 15,
      monoFont: 'Mono',
      codeSize: 13,
      motion: 'system' as const,
      fontSmoothing: true,
      themeId: 'native',
    },
    themePacks: [
      { id: 'native', name: '原生', origin: 'native' as const, appearance: 'light' as const },
    ],
  };

  it('安装新主题会追加并选中，覆盖同标识主题时不制造重复项', () => {
    const installed = installedThemePack(snapshot, pack);
    expect(installed.appearance.themeId).toBe('wallpaper');
    expect(installed.themePacks.map((entry) => entry.id)).toEqual(['native', 'wallpaper']);
    expect(installedThemePack(installed, { ...pack, name: '更新后' }).themePacks).toHaveLength(2);
  });

  it('删除当前主题会退回原生主题，删除非当前主题不改变选择', () => {
    const installed = installedThemePack(snapshot, pack);
    expect(removedThemePack(installed, 'wallpaper')).toEqual(snapshot);
    expect(removedThemePack(installed, 'not-current').appearance.themeId).toBe('wallpaper');
  });

  it('只在真正有壁纸的非原生主题上开放叠加设置', () => {
    expect(hasWallpaper(pack)).toBe(true);
    expect(hasWallpaper({ ...pack, hero: null })).toBe(false);
    expect(hasWallpaper({ ...pack, origin: 'native' })).toBe(false);
  });

  it('用主题值逐格覆盖明暗默认', () => {
    expect(overlayOf(pack, 'dark')).toEqual({
      maskColor: '#000000',
      maskOpacity: 0.7,
      panelOpacity: 0.4,
    });
  });

  it('更改与恢复叠加时保留焦点和安全区', () => {
    const changed = themePackWithOverlay(pack, { panelOpacity: 0.8, maskColor: '#ABCDEF' });
    expect(changed.heroComposition).toEqual({
      focusX: 0.2,
      safeArea: 'left',
      maskOpacity: 0.7,
      panelOpacity: 0.8,
      maskColor: '#ABCDEF',
    });
    expect(themePackWithoutOverlay(changed).heroComposition).toEqual({
      focusX: 0.2,
      safeArea: 'left',
    });
  });

  it('预览只产出受控的背景样式', () => {
    expect(previewStyleOf(pack)).toEqual({
      backgroundColor: '#101820',
      backgroundImage: 'url("data:image/png;base64,AA")',
    });
    expect(previewStyleOf(pack, false)).toEqual({ backgroundColor: '#101820' });
  });
});
