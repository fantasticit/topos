/**
 * **「试试这样问我」那几条建议必须真的有一条边。**
 *
 * 用户原话：「在壁纸档下它们和背景糊在一起，分不出是几条。」
 *
 * ## 根因不是"忘了写描边"
 *
 * 样式表里一直写着 `border: 1px solid hsl(var(--border))`——**它从来没上过屏**。
 * 实测（图片主题夹具 + `getComputedStyle`）亮暗两档都是
 * `border-top-color: rgba(0, 0, 0, 0)`。
 *
 * 压住它的有两条，缺一条都修不好：
 *
 *  1. **本仓自己那条全局规则**：`ui-material.css` 的
 *     `:root .ant-btn-text { border-color: transparent }`（**0-2-0**），原话是
 *     「文本按钮不常驻一圈边」。CSS Module 里的 `.prompt` 只有 0-1-0，输给它。
 *     ——**这一条是修之前没看出来的那个**：先只按 antd 的变体去修，屏幕上一个像素
 *     都不动，因为真正赢的那条是我们自己写的。
 *  2. **antd 的 text 变体**把 `--ant-btn-border-color` 设成 `transparent`（0-2-0），
 *     而 `.ant-btn` 的 hover / active 各写一条
 *     `border: … var(--ant-btn-border-color-hover|active)`，那两格缺省就读前一格。
 *
 * 所以这份用例把**两边真正注入的规则都摆进同一场层叠**（本仓的静态样式表在前，
 * antd 的运行时注入在后，与真实顺序一致），断言静止态最终那条边**不是透明**。
 * antd 那几条照抄自 `antd/es/button/style/variant.js` 第 19、43、107 行。
 *
 * **它守得住什么**：层叠的胜负，以及"两条压制里任何一条回来都会红"。
 * **守不住什么**：那条边在壁纸上够不够看得清——那由实机截图说。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, specificityOf, winnerOf, type CssDeclaration } from '../../../css-cascade.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../../../../src');

/**
 * 这份样式表**住在 `@topos/ui`**，本包只留一行 `@import` 转出。
 *
 * 不用 `createRequire(...).resolve()` 去取它：那条路走 `exports`，落在 `dist` 上——而
 * `vitest.alias.ts` 整份文件就是为了"工作区内的包一律从 `src` 读"而存在的
 * （在源码里把一处改坏、消费方全绿，那次事故记在那里）。按同一个相对位置取源码。
 */
const SUMMON_CSS = path.resolve(
  HERE,
  '../../../../../topos-ui/src/features/skill-catalog/ui/summon.module.css',
);

/** `:global(...)` 只是个作用域标记，对层叠与选择器形状都不贡献什么。 */
function sheet(absolute: string): string {
  return readFileSync(absolute, 'utf8').replace(/:global\(([^)]*)\)/gu, '$1');
}

/** 实测 classList：`ant-btn ant-btn-text ant-btn-color-default ant-btn-variant-text _prompt_…`。 */
const WORN = new Set([
  'prompt',
  'ant-btn',
  'ant-btn-text',
  'ant-btn-color-default',
  'ant-btn-variant-text',
]);

/** 这枚元素命不命中。只认「`:root` 前缀 + 一串类名」这一档形态，别的一律判不匹配。 */
function matches(selector: string): boolean {
  const compound = selector.replace(/^(:root)+\s+/u, '');
  const classes = compound.match(/\.[\w-]+/gu);
  return (
    classes !== null &&
    compound.replace(/\.[\w-]+/gu, '') === '' &&
    classes.every((piece) => WORN.has(piece.slice(1)))
  );
}

describe('「试试这样问我」的建议条', () => {
  it('本包只转出，正文住在 @topos/ui', () => {
    const local = readFileSync(
      path.join(SRC, 'features/skill-catalog/ui/summon.module.css'),
      'utf8',
    );
    expect(local).toContain('@topos/ui/features/skill-catalog/ui/summon.module.css');
    expect(
      createRequire(import.meta.url).resolve(
        '@topos/ui/features/skill-catalog/ui/summon.module.css',
      ),
    ).toContain('summon.module.css');
  });

  it('静止态那条边压得过两条压制，最终不是透明', () => {
    const antd = `
      .ant-btn {
        --ant-btn-border-color: #000;
        border: var(--ant-btn-border-width) var(--ant-btn-border-style) var(--ant-btn-border-color);
      }
      .ant-btn.ant-btn-variant-text, .ant-btn.ant-btn-variant-link { --ant-btn-border-color: transparent; }
    `;
    const parsed = parseCss(
      [sheet(path.join(SRC, 'shared/theme/ui-material.css')), sheet(SUMMON_CSS), antd].join('\n'),
    );

    const pick = (...properties: readonly string[]): CssDeclaration | undefined =>
      winnerOf(
        parsed.declarations.filter(
          (decl) =>
            properties.includes(decl.property) && decl.media.length === 0 && matches(decl.selector),
        ),
        parsed.layers,
      );

    // `border` 简写与 `border-color` 长写争的是同一格，一起比。
    const winner = pick('border-color', 'border');
    expect(winner).toBeDefined();
    // 简写的最后一段才是颜色；长写就是它自己。往里再解一层变量（`css-cascade.ts` 明写只解一层）。
    const colour = (winner?.value ?? '').split(/\s+(?![^(]*\))/u).at(-1) ?? '';
    const indirect = /^var\((--[\w-]+)\)$/u.exec(colour)?.[1];
    const resolved = indirect === undefined ? colour : (pick(indirect)?.value ?? colour);

    expect(resolved).not.toBe('transparent');
    // 边界是结构线，颜色必须走 token——不许在这里落一个色值字面量。
    expect(resolved).toMatch(/var\(--/u);

    /*
     * **平手不算赢。**
     *
     * 压它那两条里，`ui-material.css` 与这份样式表**同为静态样式表**——同特异度时谁赢
     * 取决于两者谁先进包，而那由打包图决定，不是这份文件说了算。所以赢的那条必须
     * **严格高一档**，不能靠源序侥幸。（上面那场层叠按"本仓在前、antd 在后"排的，
     * 那一半是真实顺序；本仓两份之间的顺序不是。）
     */
    const beats = (
      left: readonly [number, number, number],
      right: readonly [number, number, number],
    ): boolean => {
      // 三元组按位比，第一个不相等的那一位定胜负——全相等就是平手，平手不算赢。
      const at = [0, 1, 2].find((index) => left[index] !== right[index]);
      return at !== undefined && (left[at] ?? 0) > (right[at] ?? 0);
    };
    const mine = specificityOf(winner?.selector ?? '');
    expect(beats(mine, specificityOf(':root .ant-btn-text'))).toBe(true);
    expect(beats(mine, specificityOf('.ant-btn.ant-btn-variant-text'))).toBe(true);
  });
});
