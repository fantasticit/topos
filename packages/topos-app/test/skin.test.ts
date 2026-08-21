import { describe, expect, it } from 'vitest';

import {
  extractPalette,
  NATIVE_SKIN,
  NATIVE_STYLES,
  nativeSkinOf,
  nativeStyleKey,
  skinToChannels,
  surfaceFromSkin,
} from '@/skin.js';
import { THEME_ROLES } from '@/theme.js';

function solidImage(r: number, g: number, b: number, size = 8): { data: Uint8ClampedArray } {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = 255;
  }
  return { data: pixels };
}

describe('从像素取皮肤色板', () => {
  it('同一张饱和图两次结果相同，并按亮度定深浅', () => {
    const coral = solidImage(240, 160, 80);
    const first = extractPalette(coral);
    const second = extractPalette(coral);
    expect(first).toEqual(second);
    expect(first.appearance).toBe('light');
    expect(first.colors.accent).toMatch(/^#[0-9A-F]{6}$/);
    expect(first.colors.accent).not.toBe('#24C9D7');
  });

  it('暗饱和图走 dark，灰图回落默认主色', () => {
    const night = extractPalette(solidImage(40, 48, 140));
    expect(night.appearance).toBe('dark');
    const gray = extractPalette(solidImage(200, 200, 200));
    expect(gray.colors.accent).toBe('#24C9D7');
    expect(gray.appearance).toBe('light');
  });
});

describe('四色映射到语义面', () => {
  it('text/surface/accent 分别落到 foreground/card/brand，且七角色齐全', () => {
    const colors = {
      accent: '#E0B458',
      secondary: '#7A86D8',
      surface: '#171A2E',
      text: '#F0E6C8',
    };
    const surface = surfaceFromSkin(colors, 'dark');
    expect(THEME_ROLES.every((role) => surface[role].startsWith('hsl('))).toBe(true);
    expect(surface.foreground).toBe(surfaceFromSkin(colors, 'dark').foreground);
    const channels = skinToChannels(colors, 'dark');
    expect(channels.card).not.toBe(channels.background);
    expect(channels.brand).toBe(channels.accent);
    const shifted = skinToChannels({ ...colors, accent: '#FF4D4F', secondary: '#13C2C2' }, 'dark');
    expect(shifted.border).not.toBe(channels.border);
    expect(shifted.muted).not.toBe(channels.muted);
    expect(shifted.border).not.toBe(shifted.card);
    expect(surface.subtle).not.toBe(surface.foreground);
    expect(surface.subtle).not.toBe(surface.card);
  });
});

describe('原生皮肤', () => {
  it('无壁纸、id 为 native', () => {
    expect([NATIVE_SKIN.id, NATIVE_SKIN.origin, NATIVE_SKIN.hero]).toEqual([
      'native',
      'native',
      null,
    ]);
  });

  it('内置几套风格，都能按 id 找回，且都没有壁纸', () => {
    expect(NATIVE_STYLES.length).toBeGreaterThanOrEqual(4);
    expect(NATIVE_STYLES.every((style) => style.origin === 'native' && style.hero === null)).toBe(
      true,
    );
    expect(nativeSkinOf('native-paper')?.id).toBe('native-paper');
    expect(nativeSkinOf('missing')).toBeUndefined();
  });

  it('光影气泡是原生风格，按 id 能找回，风格键是 bubble', () => {
    const bubble = nativeSkinOf('native-bubble');
    expect(bubble?.id).toBe('native-bubble');
    expect(bubble?.origin).toBe('native');
    expect(bubble?.hero).toBeNull();
    expect(nativeStyleKey(bubble!)).toBe('bubble');
  });
});
