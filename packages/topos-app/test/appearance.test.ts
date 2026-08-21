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
    expect(root.dataset.glass).toBe('on');
    expect(root.dataset.skin).toBe(pictured.id);
    // 图落在普通属性上，不经自定义属性——理由见下面「壁纸走哪条属性」那一组。
    expect(root.style.backgroundImage).toContain('data:image/png;base64,aa');
    expect(root.style.getPropertyValue('--foreground')).not.toBe('');
    expect(root.style.getPropertyValue('--subtle')).not.toBe('');
    applyAppearance(root, DEFAULT_APPEARANCE, 'light');
    expect(root.dataset.bgImage).toBe('off');
    expect(root.dataset.bgMask).toBe('off');
    expect(root.dataset.glass).toBeUndefined();
    expect(root.dataset.skin).toBe(NATIVE_SKIN.id);
    expect(root.style.backgroundImage).toBe('');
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
    expect(root.dataset.glass).toBeUndefined();
    expect(root.style.getPropertyValue('--foreground')).not.toBe('');
  });

  it('光影气泡不挂壁纸，根节点记下 bubble 风格键', () => {
    const bubble = nativeSkinOf('native-bubble');
    expect(bubble).toBeDefined();
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: bubble! }, 'light');
    expect([root.dataset.skin, root.dataset.bgImage, root.dataset.nativeStyle]).toEqual([
      'native-bubble',
      'off',
      'bubble',
    ]);
    expect(root.dataset.glass).toBe('on');
    expect(root.style.backgroundImage).toBe('');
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

/**
 * **壁纸不许经 CSS 自定义属性。**
 *
 * Chromium 对自定义属性的值有一条 **2 MiB 硬上限**（实测：`about:blank` 上二分，
 * Chrome 151 的临界值是 2,097,152 字节整）。超过之后**整条声明被丢掉**——
 * `setProperty` 静默无效、`getPropertyValue` 回空串，一个错都不报。而普通属性
 * （`background-image`）同样长度照收不误，没有这个上限。
 *
 * 这条是用户实测撞出来的：Windows 上设完主题，`data-bg-image=on` 在、背景图没有。
 * 平台差异的来源是渲染引擎——Windows 的 Tauri 用 WebView2（Chromium，有上限），
 * macOS 用 WKWebView（WebKit，没有）。**换一张小图就好了**，所以它只挑大图，
 * 一直没被发现。
 *
 * 判据落在"图落在哪个属性上"，不是"变量里有没有值"：后者在 jsdom 里永远是绿的
 * （jsdom 不实现这条上限），而那正是它没能拦住这个 bug 的原因。
 */
const HUGE_HERO = `data:image/png;base64,${'A'.repeat(3_000_000)}`;

/** 实测阈值。**不是估的**：Chrome 151 上二分出来的临界值。 */
const CHROMIUM_CUSTOM_PROPERTY_MAX = 2 * 1024 * 1024;

describe('壁纸走哪条属性', () => {
  const huge = userSkinOf(HUGE_HERO, {
    appearance: 'dark',
    colors: { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
  });

  it('图直接落在 background-image 上，不经 var() 代换', () => {
    const root = document.createElement('div');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: huge }, 'dark');

    expect(root.style.backgroundImage).toContain(HUGE_HERO);
  });

  it('没有任何一个自定义属性顶着超过 2 MiB 的值', () => {
    const root = document.createElement('div');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: huge }, 'dark');

    const oversized = Array.from(root.style, (name) => name)
      .filter((name) => name.startsWith('--'))
      .filter((name) => root.style.getPropertyValue(name).length > CHROMIUM_CUSTOM_PROPERTY_MAX);
    expect(oversized).toEqual([]);
  });

  it('回到没有壁纸时把它清掉——留着会盖住原生皮肤的纯色底', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: huge }, 'dark');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: NATIVE_SKIN }, 'dark');

    expect(root.style.backgroundImage).toBe('');
  });
});
