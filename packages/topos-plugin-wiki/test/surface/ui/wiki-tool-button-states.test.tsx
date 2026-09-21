// @vitest-environment jsdom
/**
 * **阅读工具行上那三颗图标按钮（复制 / 下载 / 关系）按下去必须有反应。**
 *
 * 用户报的是「这几个按钮没有交互态」。真引擎量下来不是全无，而是**按下态不存在**：
 * 悬停给出 `rgba(0,0,0,0)` → `rgba(26,26,30,0.04)` 的一层 4% 底，按住鼠标之后
 * 十三项计算值与悬停态**逐值相同**——antd 的文本按钮档只声明了
 * `--ant-btn-bg-color-hover`，按下那一格是空的，于是 `:active` 整条无效回落，
 * 屏幕上「指上去」与「按下去」是同一个样子。
 *
 * 顺带一条：悬停与静止之间只差一个 `background-color`。
 * `openspec/changes/topos-workbench-rhythm/specs/workbench-visual-rhythm/spec.md`
 * 那条要求写着「状态不能只靠颜色表达」，所以按下态必须自带一个**形的**判据。
 *
 * ## 这份用例判什么
 *
 * 不判色值（那是表现层，也会随主题漂）。判三件事：
 *
 *   1. 模块样式里确实有一条 `:active` **匹配到了这三颗按钮**——选择器交给 DOM 自己
 *      去匹配，不 grep 文本；
 *   2. 它的特异度**严格高于** antd 运行时注入的那条同状态规则。本仓
 *      `wiki-pane.module.css` 里记着这一课：短选择器压不过 antd，写了等于没写，
 *      而屏幕上看起来只是"样式没生效"；
 *   3. 按下态与悬停态的声明**不相同**，且按下态至少有一项不是颜色属性。
 *
 * ## 它守不住什么
 *
 * 这里是 jsdom，CSS Module 的样式表根本没有被注入，所以它证明不了浏览器最终画成
 * 什么样。真引擎那一遍（forced pseudo state 读不到新值，必须用真鼠标真键盘驱动）
 * 是一次性的人工测量，结论抄在上面那段。这一层守的是层叠，不是渲染。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@/surface/ui/WikiPane.js';
import styles from '@/surface/ui/wiki-pane.module.css';
import {
  compareWeight,
  parseDeclarations,
  parseRules,
  specificityOf,
  toDomSelector,
  withoutState,
  type CssRule,
} from '@/../test/support/css-rules.js';

afterEach(cleanup);

const moduleCss = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/surface/ui/wiki-pane.module.css',
  ),
  'utf8',
);

/** 颜色那一档。判「不只靠颜色」时要把它们排掉，剩下的才是形、位、重量。 */
const COLOR_PROPERTIES = new Set([
  'background',
  'background-color',
  'color',
  'border-color',
  'outline-color',
]);

const TOOL_BUTTONS = [
  ['复制', '[data-wiki-copy]'],
  ['下载', '[data-wiki-download]'],
  ['关系（含「引用此页」）', '[data-wiki-relations]'],
] as const;

interface Candidate {
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
  readonly specificity: readonly [number, number, number];
  readonly order: number;
}

function mount(): void {
  render(
    <WikiPane
      workspaceId="one"
      workspaces={[{ id: 'one', name: 'One' }]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{
        snapshot: buildWikiSnapshot([{ path: 'top.md', text: '# 一页\n\n正文' }]),
        loading: false,
        error: undefined,
        refresh: vi.fn(),
      }}
    />,
  );
}

/** antd 是运行期注入的，所以它的真实规则只能从渲染后的 `document.styleSheets` 里读。 */
function antdRules(): readonly CssRule[] {
  const out: CssRule[] = [];
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of [...rules]) {
      const styleRule = rule as CSSStyleRule;
      if (typeof styleRule.selectorText !== 'string') {
        continue;
      }
      // jsdom 的 `CSSStyleDeclaration` 既不可迭代也没有 `item()`，只剩 `cssText` 可读。
      const declarations = parseDeclarations(styleRule.style.cssText);
      for (const selector of styleRule.selectorText.split(',')) {
        out.push({ selector: selector.trim(), declarations, order: out.length });
      }
    }
  }
  return out;
}

/** 某个状态下，落到这个元素身上的规则。选择器真交给 DOM 匹配，匹不上就不算。 */
function candidatesFor(
  rules: readonly CssRule[],
  element: Element,
  state: string,
  mapped: boolean,
): readonly Candidate[] {
  return rules.flatMap((rule) => {
    const selector = mapped
      ? toDomSelector(rule.selector, styles as Readonly<Record<string, string>>)
      : rule.selector;
    if (!selector.includes(state)) {
      return [];
    }
    try {
      if (!element.matches(withoutState(selector))) {
        return [];
      }
    } catch {
      return [];
    }
    return [
      {
        selector,
        declarations: rule.declarations,
        specificity: specificityOf(selector),
        order: rule.order,
      },
    ];
  });
}

describe('阅读工具行的图标按钮：悬停、按下、键盘焦点', () => {
  it('前提没变：这三颗仍然是 antd 的文本按钮', () => {
    mount();
    for (const [name, selector] of TOOL_BUTTONS) {
      const element = document.querySelector(selector);
      expect(element === null, name).toBe(false);
      expect(element?.className.includes('ant-btn-variant-text'), name).toBe(true);
    }
  });

  for (const [name, selector] of TOOL_BUTTONS) {
    it(`${name}：按下态由本模块给出，且压得过 antd`, () => {
      mount();
      const element = document.querySelector(selector);
      if (element === null) {
        throw new Error(`没有渲染出 ${name} 按钮`);
      }
      const mine = candidatesFor(parseRules(moduleCss), element, ':active', true);
      expect(mine.length, `${name} 没有任何模块规则匹配到 :active`).toBeGreaterThan(0);

      const theirs = candidatesFor(antdRules(), element, ':active', false);
      expect(theirs.length, 'antd 那条 :active 没被读到，下面的比较会空过').toBeGreaterThan(0);
      const strongestMine = mine.reduce((a, b) => (compareWeight(a, b) >= 0 ? a : b));
      for (const other of theirs) {
        expect(
          compareWeight(strongestMine, { specificity: other.specificity, order: 0 }) > 0,
          `${name}：${strongestMine.selector} 压不过 ${other.selector}`,
        ).toBe(true);
      }
    });

    it(`${name}：按下与悬停必须不同，且不只差一个颜色`, () => {
      mount();
      const element = document.querySelector(selector);
      if (element === null) {
        throw new Error(`没有渲染出 ${name} 按钮`);
      }
      const rules = parseRules(moduleCss);
      const flatten = (state: string): ReadonlyMap<string, string> => {
        const out = new Map<string, string>();
        for (const one of [...candidatesFor(rules, element, state, true)].sort(compareWeight)) {
          for (const [property, value] of one.declarations) {
            out.set(property, value);
          }
        }
        return out;
      };
      const hover = flatten(':hover');
      const active = flatten(':active');

      const changed = [...active].filter(([property, value]) => hover.get(property) !== value);
      expect(changed.length, `${name}：按下与悬停逐值相同`).toBeGreaterThan(0);
      expect(
        changed.some(([property]) => !COLOR_PROPERTIES.has(property)),
        `${name}：按下态只改了颜色（${changed.map(([p]) => p).join(', ')}）`,
      ).toBe(true);
    });
  }
});
