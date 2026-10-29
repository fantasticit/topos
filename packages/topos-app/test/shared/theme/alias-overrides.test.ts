import { describe, expect, it } from 'vitest';

import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { appearanceSkinOf } from '@/features/preferences/data/appearance-sync.js';
import { NATIVE_SKIN } from '@/shared/theme/skin.js';

const skin = {
  ...NATIVE_SKIN,
  aliases: {
    background: { light: '#FFFFFF', dark: '#101010' },
    foreground: { light: '#111111', dark: '#F5F5F5' },
  },
};

describe('语义色覆盖应用', () => {
  it('按当前配色应用两档，离开主题时撤销覆盖', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin }, 'light');
    expect(root.style.getPropertyValue('--background')).toBe('0 0% 100%');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin }, 'dark');
    expect(root.style.getPropertyValue('--background')).toBe('0 0% 6%');
    applyAppearance(root, DEFAULT_APPEARANCE, 'light');
    expect(root.style.getPropertyValue('--background')).toBe('');
  });

  it('宿主返回的主题包可解码语义色对', () => {
    const received = appearanceSkinOf({ ...skin, origin: 'user' });
    expect(received?.aliases).toEqual(skin.aliases);
  });
});
