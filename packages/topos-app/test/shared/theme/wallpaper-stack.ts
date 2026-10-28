/**
 * **壁纸档下「文字实际压在哪个实色上」这一条链，测试侧只有这一份。**
 *
 * 链条是：壁纸 → 遮罩（`--bg-mask`）→ 薄纱（`--surface-veil`）→ 文字。
 * 它原本私有在 `wallpaper-surfaces.test.ts` 里，`text-halo.test.ts` 要算的是同一条链
 * 上再多垫一层局部底之后的数——各抄一份的后果这个包吃过（`contrast-support.ts`
 * 开头那段记着），所以抽出来，不在第二个文件里重写。
 *
 * 合成与对比度的口径**不在这里**：那一份在 `contrast-support.ts`，这里只负责
 * 「从样式表里把该压的那几层按顺序找出来」。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCss, winnerOf, type CssDeclaration } from '../../css-cascade.js';

import { compositeOver, rgbOf, type Rgb } from './contrast-support.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

/** 一份样式表的正文。CSS 模块的 `:global(...)` 只是个作用域标记，对层叠不贡献什么。 */
export function sheet(relative: string): string {
  const css = readFileSync(path.join(SRC, relative), 'utf8').replace(/:global\(([^)]*)\)/gu, '$1');
  if (relative !== 'shared/theme/tokens.css') {
    return css;
  }
  const generated = readFileSync(path.join(SRC, 'shared/theme/palette.generated.css'), 'utf8');
  return generated + css.replace(/^@import '\.\/palette\.generated\.css';\s*/u, '');
}

const TOKENS = parseCss(sheet('shared/theme/tokens.css'));

/** 选择器里挂在根节点上的那些条件，在给定的根属性下成不成立。 */
function rootHolds(selector: string, attributes: Readonly<Record<string, string>>): boolean {
  if (!/^(?::root|html)/u.test(selector) || selector.includes(' ')) {
    return false;
  }
  return [...selector.matchAll(/\[([\w-]+)='([^']*)'\]/gu)].every(
    (pair) => attributes[pair[1] ?? ''] === pair[2],
  );
}

/** 给定一组根属性，某个 token 最终由哪一条声明给出。 */
export function tokenOf(property: string, attributes: Readonly<Record<string, string>>): string {
  const candidates = TOKENS.declarations.filter(
    (one: CssDeclaration) =>
      one.property === property && one.media.length === 0 && rootHolds(one.selector, attributes),
  );
  const winner = winnerOf(candidates, TOKENS.layers);
  if (winner === undefined) {
    throw new Error(`${property} 在 ${JSON.stringify(attributes)} 下没有任何声明`);
  }
  return winner.value;
}

/** 把值里的每一个 `var(--x)` 换成它在这组根属性下的声明，直到不再有转接。 */
export function expandVars(value: string, attributes: Readonly<Record<string, string>>): string {
  let current = value;
  for (let hop = 0; hop < 8 && current.includes('var('); hop += 1) {
    current = current.replace(/var\(\s*(--[\w-]+)\s*\)/gu, (whole, name: string) => {
      const candidates = TOKENS.declarations.filter(
        (one: CssDeclaration) =>
          one.property === name && one.media.length === 0 && rootHolds(one.selector, attributes),
      );
      return winnerOf(candidates, TOKENS.layers)?.value ?? whole;
    });
  }
  return current;
}

export const SCHEMES = ['light', 'dark'] as const;
export type Scheme = (typeof SCHEMES)[number];

/**
 * 壁纸取三种。**中间调那一档是这一轮补上的**：上一轮只算了纯黑与纯白两端，
 * 而遮罩恰恰把两端往中间拉，两端并不是最难的一档。
 */
export const PAPERS: Readonly<Record<'black' | 'gray' | 'white', Rgb>> = {
  black: [0, 0, 0],
  gray: [128, 128, 128],
  white: [255, 255, 255],
};

export function attributesOf(scheme: Scheme): Readonly<Record<string, string>> {
  return scheme === 'dark' ? { 'data-scheme': 'dark' } : {};
}

export interface Stack {
  /** 文字底下那一层的实色。 */
  readonly veil: Rgb;
  /** 某一档透明度的文字压上去之后的实色。 */
  readonly text: (tier: number) => Rgb;
}

/**
 * 薄纱压的是哪一档底色——**从样式表里读，不在这里写第二份**。
 *
 * 这一格栽过：用例把它写死成 `--card`，而 `--surface-veil` 后来改读 `--background`，
 * 于是算的是一摞**屏幕上不存在的**颜色，两边却都绿着。
 */
export function veilBaseToken(): string {
  const declared = tokenOf('--surface-veil', {});
  const named = /hsl\(\s*var\(\s*(--[\w-]+)\s*\)\s*\)/u.exec(declared)?.[1];
  if (named === undefined) {
    throw new Error(`认不出薄纱压的是哪一格：${declared}`);
  }
  return named;
}

/** 壁纸 → 遮罩 → 薄纱，算出文字实际压在哪个实色上。 */
export function stackOf(
  scheme: Scheme,
  paper: keyof typeof PAPERS,
  opacity: number,
  base?: string,
): Stack {
  const attributes = attributesOf(scheme);
  const mask = tokenOf('--bg-mask', attributes);
  const maskAlpha = Number(/\/\s*([\d.]+)/u.exec(mask)?.[1] ?? '1');
  const masked = compositeOver(rgbOf(mask), maskAlpha, PAPERS[paper]);
  const veil = compositeOver(rgbOf(tokenOf(base ?? veilBaseToken(), attributes)), opacity, masked);
  const foreground = rgbOf(tokenOf('--foreground', attributes));
  return { veil, text: (tier) => compositeOver(foreground, tier, veil) };
}
