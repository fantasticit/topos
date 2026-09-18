/**
 * **浮层进场 / 退场动画不许落到箭头身上。**
 *
 * 同目录的 `overlay-arrow.browser.test.ts` 用真引擎的几何证明「不跳」，但那一支不在
 * `pnpm test` 的范围内。这一份是日常门禁上的那道防线，判的是同一件事的上游：
 * **那两条动画选择器到底匹不匹配箭头元素**。
 *
 * 判法不是 grep 文本，是把选择器交给 DOM 自己去匹配——`:not([class*='-arrow'])` 写
 * 对没写对、`> *` 的层级对不对，只有真匹配一遍才知道。文本比对连「把 `:not` 写在了
 * 错的那一段上」都发现不了。
 *
 * 箭头为什么必须排除，见 `overlay-motion.css` 里那段注释（关键帧的 `transform` 会把
 * antd 给箭头的落位整条顶掉，动画类名摘掉时一次性弹回）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { parseCss } from '../../css-cascade.js';

const cssPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../src/shared/theme/overlay-motion.css',
);
const parsed = parseCss(readFileSync(cssPath, 'utf8'));

/** 只取真正给元素挂上进场 / 退场关键帧的那些选择器。 */
function selectorsFor(keyframe: string): readonly string[] {
  return parsed.declarations
    .filter(
      (one) =>
        one.property === 'animation' && one.value.startsWith(keyframe) && one.media.length === 0,
    )
    .map((one) => one.selector);
}

/** antd 浮层的真实形状：箭头与面板都是定位容器的**直接**子元素。 */
function mountOverlay(
  prefix: string,
  motionClass: string,
): {
  readonly arrow: HTMLElement;
  readonly panel: HTMLElement;
} {
  const root = document.createElement('div');
  root.className = `ant-${prefix} ${motionClass} ant-${prefix}-placement-top`;
  const arrow = document.createElement('div');
  arrow.className = `ant-${prefix}-arrow`;
  const panel = document.createElement('div');
  panel.className = `ant-${prefix}-inner`;
  root.append(arrow, panel);
  document.body.append(root);
  return { arrow, panel };
}

const OVERLAYS = ['tooltip', 'popover', 'dropdown'] as const;

afterEach(() => {
  document.body.replaceChildren();
});

describe('浮层进场 / 退场动画的作用范围', () => {
  it('两条选择器都确实被解析出来了', () => {
    // 解析不出来的话下面每一条都会「因为没有选择器」而空过——那是杀不死的绿。
    expect(selectorsFor('overlay-enter').length).toBeGreaterThan(0);
    expect(selectorsFor('overlay-exit').length).toBeGreaterThan(0);
  });

  for (const prefix of OVERLAYS) {
    it(`${prefix} 进场时动画挂在面板上、不挂在箭头上`, () => {
      const { arrow, panel } = mountOverlay(
        prefix,
        `ant-zoom-big-appear ant-zoom-big-appear-active`,
      );
      const selectors = selectorsFor('overlay-enter');

      expect(selectors.some((one) => panel.matches(one))).toBe(true);
      expect(selectors.some((one) => arrow.matches(one))).toBe(false);
    });

    it(`${prefix} 退场时动画挂在面板上、不挂在箭头上`, () => {
      const { arrow, panel } = mountOverlay(prefix, 'ant-zoom-big-leave ant-zoom-big-leave-active');
      const selectors = selectorsFor('overlay-exit');

      expect(selectors.some((one) => panel.matches(one))).toBe(true);
      expect(selectors.some((one) => arrow.matches(one))).toBe(false);
    });
  }

  it('自建浮层的箭头同样排除在外', () => {
    const root = document.createElement('div');
    root.setAttribute('data-overlay-motion', '');
    const arrow = document.createElement('div');
    arrow.className = 'topos-overlay-arrow';
    const panel = document.createElement('div');
    panel.className = 'topos-overlay-panel';
    root.append(arrow, panel);
    document.body.append(root);

    const selectors = selectorsFor('overlay-enter');
    expect(selectors.some((one) => panel.matches(one))).toBe(true);
    expect(selectors.some((one) => arrow.matches(one))).toBe(false);
  });
});
