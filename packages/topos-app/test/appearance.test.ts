import { describe, expect, it } from 'vitest';

import {
  applyAppearance,
  DEFAULT_APPEARANCE,
  readImageFile,
  skinFromImageFile,
  snapTypeSize,
  TYPE_SIZE_STEPS,
} from '@/appearance.js';
import { NATIVE_SKIN, nativeSkinOf, userSkinOf } from '@/skin.js';

const pictured = userSkinOf('data:image/png;base64,aa', {
  appearance: 'dark',
  colors: {
    accent: '#E0B458',
    secondary: '#7A86D8',
    surface: '#171A2E',
    text: '#F0E6C8',
  },
});

describe('字号分档', () => {
  it('七档均匀档位，默认是第二档，就近吸附', () => {
    expect([
      TYPE_SIZE_STEPS.length,
      TYPE_SIZE_STEPS[1],
      snapTypeSize(12),
      snapTypeSize(14),
      snapTypeSize(Number.NaN),
    ]).toEqual([7, DEFAULT_APPEARANCE.typeSize, 12, 15, DEFAULT_APPEARANCE.typeSize]);
  });
});

describe('外观应用到根节点', () => {
  it('有皮肤壁纸就标 on 并写下色板，回到原生就清掉', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: pictured }, 'dark');
    expect(root.dataset.bgImage).toBe('on');
    expect(root.dataset.bgMask).toBe('on');
    expect(root.dataset.skin).toBe(pictured.id);
    expect(root.style.getPropertyValue('--bg-image')).toContain('data:image/png;base64,aa');
    expect(root.style.getPropertyValue('--foreground')).not.toBe('');
    expect(root.style.getPropertyValue('--subtle')).not.toBe('');
    applyAppearance(root, DEFAULT_APPEARANCE, 'light');
    expect(root.dataset.bgImage).toBe('off');
    expect(root.dataset.bgMask).toBe('off');
    expect(root.dataset.skin).toBe(NATIVE_SKIN.id);
    expect(root.style.getPropertyValue('--bg-image')).toBe('');
    expect(root.style.getPropertyValue('--foreground')).toBe('');
    expect(root.style.getPropertyValue('--subtle')).toBe('');
  });

  it('原生纸张风格不挂壁纸，但会写下色板通道', () => {
    const paper = nativeSkinOf('native-paper');
    expect(paper).toBeDefined();
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: paper! }, 'light');
    expect([root.dataset.skin, root.dataset.bgImage, root.dataset.nativeStyle]).toEqual([
      'native-paper',
      'off',
      'paper',
    ]);
    expect(root.style.getPropertyValue('--foreground')).not.toBe('');
  });
});

describe('读上传的背景图', () => {
  it('非图片不读', async () => {
    const file = new File(['not-image'], 'note.txt', { type: 'text/plain' });
    await expect(readImageFile(file)).resolves.toBeUndefined();
  });

  it('图片读得出皮肤，解不开像素也有回落色板', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'wall.png', { type: 'image/png' });
    const skin = await skinFromImageFile(file, 'light');
    expect(skin?.origin).toBe('user');
    expect(skin?.hero?.startsWith('data:image/png')).toBe(true);
  });
});
