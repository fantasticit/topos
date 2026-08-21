/**
 * **一屏上吃 `backdrop-filter` 的盒子有个硬上界，而且它不随列表长度增长。**
 *
 * 这条规则同时是 Apple 的层次规则和我们的性能预算（WWDC25「always avoid glass on
 * glass」+ 每层 backdrop 每帧重采一次背景，出处写在 `tokens.css` 头部）。
 *
 * **旧那条审计是同义反复。** 它筛出"选择器文本里含 `[data-liquid-glass]` 或
 * `[data-scroll-pane]`"的规则，再断言这些规则不挂 backdrop——而那些规则本来就是
 * 为关掉 backdrop 写的，所以永远绿。它守不住真正的不变量（"所有滚动区都挂了
 * `data-scroll-pane`"），而实测那个不变量根本不成立：设置面板是一个 antd `Modal`，
 * 既不是玻璃壳也没挂 `data-scroll-pane`，它内部两个 `overflow-y: auto` 里的每一颗
 * 按钮、每一个输入框都各挂了一层 18px 的 backdrop。
 *
 * 所以断言挪到**渲染出来的 DOM 那一侧**：把两份样式表按层叠算一遍，对屏幕上每一个
 * 元素问"它最终吃到的 `backdrop-filter` 是不是 `none`"，然后数个数。判据是**个数**，
 * 不是色值也不是选择器文本。
 *
 * 两条断言各挡一半：
 *   1. 绝对上界——闭表就那么几面（顶栏、对话框内容、下拉面板、玻璃壳的 effect 层）。
 *   2. **与列表长度无关**——同一屏，主题从 1 套变成 12 套，个数一个都不许多。
 *      线性增长正是这次要拦的那个形态，而它只有在这一层才看得见。
 *
 * 这条审计守不住的东西见 `css-cascade.ts` 头部；最要紧的一条：它算的是层叠，
 * 不是浏览器真的渲染成什么样。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { nativeSkinOf, type SkinManifest } from '@/skin.js';

import { matchesRoot, parseCss, winnerOf, type CssDeclaration } from './css-cascade.js';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function read(name: string): string {
  return readFileSync(path.join(srcDir, name), 'utf8');
}

const tokens = parseCss(read('tokens.css'));
const surfaces = parseCss(read('glass-surfaces.css'));

/** 两份样式表拼成一条流：`tokens.css` 先加载（`main.tsx` 的 import 顺序）。 */
const sheet = {
  layers: tokens.layers,
  declarations: [
    ...tokens.declarations,
    ...surfaces.declarations.map((declaration) => ({
      ...declaration,
      order: declaration.order + tokens.declarations.length,
    })),
  ],
};

/** 玻璃开着、亮色、没开任何无障碍偏好——最"重"的那一档，上界要在这里成立。 */
const ROOT_ATTRIBUTES = { 'data-glass': 'on' } as const;

function tokenValue(name: string): string {
  const won = winnerOf(
    sheet.declarations.filter(
      (declaration) =>
        declaration.property === name &&
        declaration.media.length === 0 &&
        matchesRoot(declaration.selector, ROOT_ATTRIBUTES),
    ),
    sheet.layers,
  );
  return won?.value ?? '';
}

/** `var(--x)` 直查一层；这两份文件里 backdrop 只会写成 token 或 `none`。 */
function resolved(value: string): string {
  const reference = /^var\((--[\w-]+)\)$/.exec(value.trim());
  return reference === null ? value.trim() : tokenValue(reference[1] ?? '');
}

const backdropRules: readonly CssDeclaration[] = sheet.declarations.filter(
  (declaration) => declaration.property === 'backdrop-filter' && declaration.media.length === 0,
);

/** 控件那一档：按钮、输入框、选择器。它们**一个都不许**吃 backdrop。 */
const CONTROL = '.ant-btn, .ant-input, .ant-input-affix-wrapper, .ant-select-selector';

/**
 * 把吃 backdrop 的盒子分成两堆：**材料面**与**控件**。
 *
 * 分开数而不是数一个总数：总数只能设一个宽松上界（"个位数"），而实测里
 * 一个控件配方漏出来只多两三个盒子——照样在上界之内，却已经是"数量随列表增长"
 * 那个形态的开头。两个桶各自钉死才拦得住：控件恒为 0，材料面是一张闭表。
 */
function backdropCensus(): { readonly surfaces: number; readonly controls: number } {
  const boxes = boxesWithBackdrop();
  const controls = boxes.filter((element) => element.matches(CONTROL));
  return { surfaces: boxes.length - controls.length, controls: controls.length };
}

/** 屏幕上最终吃到非 `none` backdrop 的盒子。 */
function boxesWithBackdrop(): readonly Element[] {
  return [...document.querySelectorAll('*')].filter((element) => {
    const matched = backdropRules.filter((rule) => {
      try {
        return element.matches(rule.selector);
      } catch {
        return false;
      }
    });
    const won = winnerOf(matched, sheet.layers);
    return won !== undefined && resolved(won.value) !== 'none';
  });
}

function userSkin(index: number): SkinManifest {
  return {
    schemaVersion: 1,
    id: `user-${index}`,
    name: `主题 ${index}`,
    origin: 'user',
    appearance: 'light',
    hero: null,
    colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
  };
}

function openSettings(skins: readonly SkinManifest[]): void {
  render(
    <App
      initial={{
        ...initialState(),
        overlay: 'settings',
        // 气泡是原生档里唯一开玻璃的一套（`appearance.ts` 的 `writeGlassFlag`）。
        skin: nativeSkinOf('native-bubble')!,
        skins: [...skins],
      }}
    />,
  );
}

afterEach(() => {
  cleanup();
  const root = document.documentElement;
  for (const name of ['data-glass', 'data-scheme', 'data-skin', 'data-native-style']) {
    root.removeAttribute(name);
  }
});

describe('一屏上的 backdrop 预算', () => {
  it('样式表里确实有挂 backdrop 的规则——不然下面两条是同义反复', () => {
    expect(backdropRules.length).toBeGreaterThan(0);
    expect(backdropRules.filter((rule) => resolved(rule.value) !== 'none').length).toBeGreaterThan(
      0,
    );
  });

  /*
   * 材料面那张闭表，逐条都点得出名字：顶栏 1、对话框 1、两面玻璃壳（侧栏与输入坞）
   * 的 effect 层各 1。控件恒为 0。这一屏还开着设置面板——正是实测里 backdrop
   * 泛滥得最厉害的那一屏。
   */
  it('设置面板开着时：控件一个都不吃 backdrop，材料面就那几张', () => {
    openSettings([userSkin(1)]);

    // 先确认玻璃真的开着：没开的话所有选择器都不匹配，个数恒为 0，这条就白测了。
    expect(document.documentElement.dataset.glass).toBe('on');
    expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull();
    expect(document.querySelectorAll(CONTROL).length).toBeGreaterThan(10);

    expect(backdropCensus()).toEqual({ surfaces: 4, controls: 0 });
  });

  /*
   * **上界不许靠"配方压根没生效"来达成。**
   *
   * 实测踩过：浮层那条配方写的是 `.ant-modal-content`，而 antd 6 的 modal 产物里
   * 根本没有这个类名（只有 `.ant-modal-container`）——于是对话框一直没上材料，
   * 而"个数很小"这件事看起来还挺好。类名跟着组件库漂是常态，所以点名钉住：
   * 对话框开着时，**它自己那一面必须在名单里**。
   */
  it('对话框开着时，它自己那一面真的在吃 backdrop', () => {
    openSettings([userSkin(1)]);

    const surface = document.querySelector('.ant-modal .ant-modal-container');
    expect(surface).not.toBeNull();
    expect(boxesWithBackdrop()).toContain(surface);
  });

  it('主题从 1 套变成 12 套，吃 backdrop 的盒子一个都不多', () => {
    openSettings([userSkin(1)]);
    const few = boxesWithBackdrop().length;
    const fewCards = document.querySelectorAll('[data-skin-option]').length;
    cleanup();

    openSettings(Array.from({ length: 12 }, (_, at) => userSkin(at + 1)));
    const many = boxesWithBackdrop().length;
    const manyCards = document.querySelectorAll('[data-skin-option]').length;

    // 列表真的变长了，否则"个数没变"什么都不说明。
    expect(manyCards).toBeGreaterThan(fewCards);
    expect(many).toBe(few);
  });
});
