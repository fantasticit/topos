/**
 * **壁纸的焦点与安全区落在 `background-position` 上。**
 *
 * 不是 `object-position`：壁纸不是一个 `<img>`，它由 `applyAppearance` 直接设在根
 * 元素的 `background-image` 上（图走普通属性，因为 Chromium 对自定义属性有 2 MiB
 * 硬上限，几 MB 的 data URL 会被静默丢掉——那正是 Windows 上背景图不见的根因）。
 * **位置是个几十字节的百分比串，走自定义属性没问题**，搬的是位置不是图。
 *
 * 这一组的判据取自 S1 初稿（`openspec/changes/topos-theme-palette-expansion/assets/`
 * 的 `hero-composition-wide.png` / `hero-composition-narrow.png`），用例里的窗口尺寸、
 * 焦点与像素读数与图上印的逐位相同，因此两边可以互相对账。
 *
 * **验收口径只有两句，别写成别的**（design 决定五）：
 *
 *  1. `safeArea` 保证的是**焦点**落在侧栏之外，不是整块主体不被遮挡——清单里没有
 *     主体半径这一项，`focusX` 很小时主体左半边仍会压着侧栏一点。
 *  2. **宽窗口下 `cover` 只放大不平移**，`focusX` 完全不起作用，两版水平读数逐位
 *     相同。所以纵向必须单独断言，只断言水平位置的用例在那一档是空的。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { SIDEBAR_WIDTH } from '@/app/shell/AppShell.js';

import { parseCss } from '../../css-cascade.js';
import { coverSize, focalPointOf, offsetOf, positionOf } from './hero-geometry.js';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/shared/theme/tokens.css',
  ),
  'utf8',
);

const PARSED = parseCss(SHEET);

/** 样式表里每一条 `background-position`，按源序。 */
function positions(): readonly { readonly selector: string; readonly value: string }[] {
  return PARSED.declarations
    .filter((one) => one.property === 'background-position')
    .map((one) => ({ selector: one.selector, value: one.value }));
}

function valueFor(selector: string): string {
  const found = positions().find((one) => one.selector === selector);
  if (found === undefined) {
    throw new Error(`样式表里没有 ${selector} 这一条 background-position`);
  }
  return found.value;
}

/**
 * 空白归一：Prettier 会按自己的宽度折行，折断一条 `calc()` 时还会在括号内侧各留一个
 * 空格。**折行不改变这条声明是哪一条**，所以对照之前把空白压平。
 */
function tight(value: string): string {
  return value.replace(/\s+/gu, ' ').replace(/\(\s+/gu, '(').replace(/\s+\)/gu, ')').trim();
}

const FOCUS_ONLY = "html[data-hero-focus='on']";
const SAFE_LEFT = "html[data-hero-focus='on'][data-hero-safe-area='left']";

/** 一张 16:9 的壁纸。与初稿同一张，读数才对得上。 */
const IMAGE = { width: 1600, height: 900 };
/** 初稿那两档窗口：16:9 拉扁的宽窗口，与拉成竖条的窄窗口。 */
const WIDE = { width: 1120, height: 320 };
const NARROW = { width: 500, height: 560 };

function vars(focus: { readonly x: number; readonly y: number }): Record<string, string> {
  return {
    '--hero-focus-x': String(focus.x),
    '--hero-focus-y': String(focus.y),
    '--sidebar-w': `${String(SIDEBAR_WIDTH)}px`,
  };
}

describe('壁纸构图落在 background-position 上', () => {
  it('落点是 background-position，样式表里一处 object-position 都没有', () => {
    expect(positions().length).toBeGreaterThan(0);
    expect(SHEET).not.toContain('object-position');
  });

  /**
   * **缺省必须与今天逐位相同。**
   *
   * 不给构图的主题一个自定义属性都不会被写下去，于是走的仍然是基础那一条规则。
   * 把 `center` 改写成一条等价的 calc 也算改了行为：等价只在数值上成立，而这一条
   * 是「本次改动对既有主题零影响」的全部证据。
   */
  it('基础那一条仍然是写死的 center——不给构图的主题一个像素都不动', () => {
    expect(valueFor('html')).toBe('center');
  });

  it('两条新声明与 S1 初稿图上印的逐字相同', () => {
    expect(tight(valueFor(FOCUS_ONLY))).toBe(
      'calc(var(--hero-focus-x) * 100%) calc(var(--hero-focus-y) * 100%)',
    );
    expect(tight(valueFor(SAFE_LEFT))).toBe(
      'calc(var(--hero-focus-x) * 100% + var(--sidebar-w) * (1 - var(--hero-focus-x)))' +
        ' calc(var(--hero-focus-y) * 100%)',
    );
  });

  /**
   * 安全区那条 calc 引用的侧栏宽度必须与窗口里真正那条侧栏同宽。两处各写一个数的话，
   * 改宽侧栏之后焦点仍按旧宽度让，而屏幕上没有任何一处报错。
   */
  it('--sidebar-w 与窗口里那条侧栏同宽', () => {
    const declared = PARSED.declarations.find((one) => one.property === '--sidebar-w');

    expect(declared?.value).toBe(`${String(SIDEBAR_WIDTH)}px`);
  });
});

describe('窄窗口：焦点与安全区各解决一件事', () => {
  const focus = { x: 0.14, y: 0.46 };

  it('今天这条写死的 center 把主体整个裁到窗口左边之外', () => {
    const point = focalPointOf(positionOf(valueFor('html')), focus, NARROW, IMAGE);

    // 初稿读数：第 -108 像素（窗口宽度的 -22%）。
    expect(Math.round(point.x)).toBe(-108);
  });

  it('只给焦点：主体回到窗口里，但落在侧栏底下——这一条不是焦点要解决的问题', () => {
    const point = focalPointOf(positionOf(valueFor(FOCUS_ONLY), vars(focus)), focus, NARROW, IMAGE);

    // 初稿读数：第 70 像素（窗口宽度的 14%），而侧栏占前 236 像素。
    expect(Math.round(point.x)).toBe(70);
    expect(point.x).toBeLessThan(SIDEBAR_WIDTH);
  });

  /**
   * **验收口径就是这一句**：焦点落在侧栏之外。不许写成「主体完全不被遮挡」——
   * 清单里没有主体半径这一项，那句话做不到（design 决定五第 1 条）。
   */
  it('安全区：焦点落在侧栏之外，且落在侧栏右边那一块的 focusX 处', () => {
    const point = focalPointOf(positionOf(valueFor(SAFE_LEFT), vars(focus)), focus, NARROW, IMAGE);

    // 初稿读数：第 273 像素（窗口宽度的 55%）。
    expect(Math.round(point.x)).toBe(273);
    expect(point.x).toBeGreaterThan(SIDEBAR_WIDTH);
    // 参考系从整扇窗换成了侧栏右边那一块：侧栏宽 + 剩下那块的 focusX。
    expect(point.x).toBeCloseTo(SIDEBAR_WIDTH + (NARROW.width - SIDEBAR_WIDTH) * focus.x, 6);
  });
});

/**
 * **宽窗口这一档，水平方向没得裁。**
 *
 * 窗口比图还扁时 `cover` 是高度定的缩放，图的宽度正好等于窗口宽度——`background-position`
 * 的百分比乘的是 (盒宽 − 图宽) = 0，`focusX` 一个像素都挪不动。所以这一档要断言的是
 * 纵向；只断言水平位置的用例在这里是空的。
 */
describe('宽窗口：差别全在纵向', () => {
  const focus = { x: 0.22, y: 0.17 };

  it('水平方向逐位相同——cover 只放大不平移，focusX 在这一档不起作用', () => {
    const today = focalPointOf(positionOf(valueFor('html')), focus, WIDE, IMAGE);
    const composed = focalPointOf(
      positionOf(valueFor(FOCUS_ONLY), vars(focus)),
      focus,
      WIDE,
      IMAGE,
    );

    expect(coverSize(WIDE, IMAGE).width).toBe(WIDE.width);
    expect(composed.x).toBe(today.x);
    // 初稿读数：两版都是第 246 像素（窗口宽度的 22%）。
    expect(Math.round(composed.x)).toBe(246);
  });

  it('纵向把主体从窗口上沿之外拉回窗口里——这一档的全部收益在这里', () => {
    const today = focalPointOf(positionOf(valueFor('html')), focus, WIDE, IMAGE);
    const composed = focalPointOf(
      positionOf(valueFor(FOCUS_ONLY), vars(focus)),
      focus,
      WIDE,
      IMAGE,
    );

    // 初稿读数：今天第 -48 像素（窗口上沿之外），改后第 54 像素。
    expect(Math.round(today.y)).toBe(-48);
    expect(Math.round(composed.y)).toBe(54);
    expect(today.y).toBeLessThan(0);
    expect(composed.y).toBeGreaterThan(0);
  });
});

/**
 * **让开侧栏是靠平移，而平移在图没有水平余量时会在最左边留一条露底的窄带。**
 *
 * 这条带子宽 `(盒宽 − 图宽) × focusX + 侧栏宽 × (1 − focusX)`，而前一项恒不为正，
 * 所以**它永远不宽于侧栏本身**（`focusX` 为 0 时正好等宽）——也就是说它落在侧栏自己的宽度之内。这不是一个可以
 * 消掉的缺陷：窗口没有水平余量时，任何把焦点右推的做法都要从左边借这段距离。
 * 收得掉它的唯一办法是再收一个「图可以被放得比 cover 更大」的字段，不值。
 *
 * 界面那一侧据此在这一档补了一层 `--background` 垫底：露出来的是主题自己的底色，
 * 不是画布白。
 */
describe('安全区的代价：最左边那条露底带子', () => {
  it('带子永远不宽于侧栏，因此落在侧栏自己的宽度之内', () => {
    for (const box of [WIDE, NARROW, { width: 1400, height: 900 }, { width: 900, height: 300 }]) {
      for (const focusX of [0, 0.14, 0.5, 1]) {
        const position = positionOf(valueFor(SAFE_LEFT), vars({ x: focusX, y: 0.5 }));
        const gap = offsetOf(position.x, box.width, coverSize(box, IMAGE).width);

        expect(gap).toBeLessThanOrEqual(SIDEBAR_WIDTH);
      }
    }
  });

  it('那一档补了一层底色，露出来的不是画布白', () => {
    const backing = PARSED.declarations.filter(
      (one) => one.property === 'background-color' && one.selector.includes('data-hero-safe-area'),
    );

    expect(backing).toHaveLength(1);
  });
});
