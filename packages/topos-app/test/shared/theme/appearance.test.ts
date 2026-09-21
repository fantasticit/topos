import { describe, expect, it } from 'vitest';

import {
  DEFAULT_APPEARANCE,
  TYPE_SIZE_STEPS,
  applyAppearance,
  readImageFile,
  skinFromImageFile,
  snapTypeSize,
} from '@/shared/theme/appearance.js';
import { NATIVE_SKIN, hexToChannel, nativeSkinOf, userSkinOf } from '@/shared/theme/skin.js';
import { THEME_ROLES } from '@/shared/theme/theme.js';
import { DEFAULT_OVERLAY } from '@/shared/theme/wallpaper-overlay.js';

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
  it('八档字号档位，默认是第二档，就近吸附', () => {
    expect([
      TYPE_SIZE_STEPS.length,
      TYPE_SIZE_STEPS[1],
      snapTypeSize(12),
      snapTypeSize(14),
      snapTypeSize(Number.NaN),
    ]).toEqual([8, DEFAULT_APPEARANCE.typeSize, 12, 14, DEFAULT_APPEARANCE.typeSize]);
  });
});

describe('外观应用到根节点', () => {
  it('有皮肤壁纸就挂上背景图并写下色板，回到原生就清掉', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: pictured }, 'dark');
    expect(root.dataset.bgImage).toBe('on');
    expect(root.dataset.bgMask).toBe('on');
    expect(root.dataset.skin).toBe(pictured.id);
    // 图落在普通属性上，不经自定义属性——理由见下面「壁纸走哪条属性」那一组。
    expect(root.style.backgroundImage).toContain('data:image/png;base64,aa');
    /*
     * **按闭集逐条断，不点名其中几条**：点名的那份名单不会跟着 `THEME_ROLES` 一起改。
     * 实测过一次——挑 `--foreground` 与 `--subtle` 两条时，「换回内置材质不撤 `--brand`」
     * 这个变异一条用例都杀不掉，而那正是这一组存在的理由（内联样式压过一切，留着的
     * 那一条会让 `tokens.css` 里的缺省永远轮不到生效，且没有任何一处报错）。
     */
    for (const property of [...THEME_ROLES.map((role) => `--${role}`), '--subtle']) {
      expect(root.style.getPropertyValue(property)).not.toBe('');
    }
    applyAppearance(root, DEFAULT_APPEARANCE, 'light');
    expect(root.dataset.bgImage).toBe('off');
    expect(root.dataset.bgMask).toBe('off');
    expect(root.dataset.skin).toBe(NATIVE_SKIN.id);
    expect(root.style.backgroundImage).toBe('');
    for (const property of [...THEME_ROLES.map((role) => `--${role}`), '--subtle']) {
      expect(root.style.getPropertyValue(property)).toBe('');
    }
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

/**
 * **构图落到根节点上的那一半。**
 *
 * 位置走自定义属性（几十字节，离 Chromium 那条 2 MiB 硬上限差着六个数量级），
 * 图仍旧直设 `background-image`。样式表那一半、以及焦点最终落在窗口第几像素，
 * 由 `hero-composition.test.ts` 守。
 */
describe('壁纸构图写到根节点上', () => {
  const composed = {
    ...pictured,
    heroComposition: { focusX: 0.14, focusY: 0.46, safeArea: 'left' as const },
  };

  it('给了构图就挂上标记并写下两个轴', () => {
    const root = document.createElement('div');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: composed }, 'dark');

    expect([root.dataset.heroFocus, root.dataset.heroSafeArea]).toEqual(['on', 'left']);
    expect([
      root.style.getPropertyValue('--hero-focus-x'),
      root.style.getPropertyValue('--hero-focus-y'),
    ]).toEqual(['0.14', '0.46']);
    // 图仍旧直设，不跟着位置一起搬进自定义属性。
    expect(root.style.backgroundImage).toContain('data:image/png;base64,aa');
  });

  /**
   * **两个轴各补各的**。只钉其中一格的话，另一格漏掉那个兜底一条用例都不会红——
   * 而漏掉的后果是那条 `calc(var(--hero-focus-x) * 100%)` 引用不到值，整条
   * `background-position` 当场作废，CSS 不报错，壁纸跳回左上角。
   */
  it('缺一个轴就按正中补上——不补的话那条 calc 整条作废，而 CSS 不报错', () => {
    const onlyX = document.createElement('div');
    applyAppearance(
      onlyX,
      { ...DEFAULT_APPEARANCE, skin: { ...pictured, heroComposition: { focusX: 0.2 } } },
      'dark',
    );

    expect([
      onlyX.style.getPropertyValue('--hero-focus-x'),
      onlyX.style.getPropertyValue('--hero-focus-y'),
    ]).toEqual(['0.2', '0.5']);
    expect(onlyX.dataset.heroSafeArea).toBeUndefined();

    const onlyY = document.createElement('div');
    applyAppearance(
      onlyY,
      { ...DEFAULT_APPEARANCE, skin: { ...pictured, heroComposition: { focusY: 0.3 } } },
      'dark',
    );

    expect([
      onlyY.style.getPropertyValue('--hero-focus-x'),
      onlyY.style.getPropertyValue('--hero-focus-y'),
    ]).toEqual(['0.5', '0.3']);
  });

  /**
   * **缺省必须与今天逐位相同。** 一个属性都不写、一个标记都不挂，于是样式表里那条
   * 写死的 `background-position: center` 仍然是最终生效的那一条。
   */
  it('不给构图的主题一个属性都不写——缺省就是今天那条 center', () => {
    const root = document.createElement('div');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: pictured }, 'dark');

    expect([root.dataset.heroFocus, root.dataset.heroSafeArea]).toEqual([undefined, undefined]);
    expect([
      root.style.getPropertyValue('--hero-focus-x'),
      root.style.getPropertyValue('--hero-focus-y'),
    ]).toEqual(['', '']);
  });

  /**
   * **给了就写、没给就撤**——本仓在这条上栽过：内联样式压过一切，上一套留下的那几格
   * 会让样式表里的缺省永远轮不到生效，而没有任何一处报错。
   */
  it('换成一套不带构图的主题时撤干净，换回内置材质也一样', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: composed }, 'dark');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: pictured }, 'dark');
    expect([root.dataset.heroFocus, root.dataset.heroSafeArea]).toEqual([undefined, undefined]);
    expect(root.style.getPropertyValue('--hero-focus-x')).toBe('');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: composed }, 'dark');
    applyAppearance(root, DEFAULT_APPEARANCE, 'light');
    expect([root.dataset.heroFocus, root.dataset.heroSafeArea]).toEqual([undefined, undefined]);
    expect(root.style.getPropertyValue('--hero-focus-y')).toBe('');
  });
});

/**
 * **壁纸叠加落到根节点上的那一半。**
 *
 * 缺省、逐格补与「设过没有」的判定由 `wallpaper-overlay.test.ts` 守；这一节只守
 * **接上了没有**——本仓出过「有实现、有用例、有导出，全仓零调用者」。
 */
describe('壁纸叠加写到根节点上', () => {
  const tinted = {
    ...pictured,
    heroComposition: { maskColor: '#112233', maskOpacity: 0.3, panelOpacity: 0.8 },
  };

  it('设过的遮罩与面板浓度都写到根节点上', () => {
    const root = document.createElement('div');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: tinted }, 'dark');

    expect(root.style.getPropertyValue('--bg-mask')).toBe(`${hexToChannel('#112233')} / 0.3`);
    expect(root.style.getPropertyValue('--surface-veil-opacity')).toBe('80%');
  });

  it('没设过的主题一格都不写——样式表里那两档才轮得到生效', () => {
    const root = document.createElement('div');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: pictured }, 'dark');

    expect([
      root.style.getPropertyValue('--bg-mask'),
      root.style.getPropertyValue('--surface-veil-opacity'),
    ]).toEqual(['', '']);
  });

  /**
   * **给了就写、没给就撤**：内联样式压过一切，上一套壁纸留下的那两格会让样式表里的
   * 缺省永远轮不到生效——现象是换了一张壁纸、遮罩还是上一张那个颜色。
   */
  it('换成没设过叠加的主题、或换回内置材质时都撤干净', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: tinted }, 'dark');

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: pictured }, 'dark');
    expect([
      root.style.getPropertyValue('--bg-mask'),
      root.style.getPropertyValue('--surface-veil-opacity'),
    ]).toEqual(['', '']);

    applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: tinted }, 'dark');
    applyAppearance(root, DEFAULT_APPEARANCE, 'light');
    expect([
      root.style.getPropertyValue('--bg-mask'),
      root.style.getPropertyValue('--surface-veil-opacity'),
    ]).toEqual(['', '']);
  });

  /**
   * **落哪一档缺省由传进来的明暗说了算。** 只设了浓度、没设颜色的皮肤，在暗色档补的
   * 是黑、亮色档补的是白——按皮肤自己那一格算的话，用户在一套浅色皮肤上开深色时
   * 会拿到一层白遮罩压 30%，而屏幕上其余部分都是暗的。
   */
  it('只设了浓度时，遮罩颜色按当前明暗那一档补', () => {
    const half = {
      ...pictured,
      heroComposition: { maskOpacity: 0.3 },
    };
    const dark = document.createElement('div');
    const light = document.createElement('div');

    applyAppearance(dark, { ...DEFAULT_APPEARANCE, skin: half }, 'dark');
    applyAppearance(light, { ...DEFAULT_APPEARANCE, skin: half }, 'light');

    expect(dark.style.getPropertyValue('--bg-mask')).toBe(
      `${hexToChannel(DEFAULT_OVERLAY.dark.maskColor)} / 0.3`,
    );
    expect(light.style.getPropertyValue('--bg-mask')).toBe(
      `${hexToChannel(DEFAULT_OVERLAY.light.maskColor)} / 0.3`,
    );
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
