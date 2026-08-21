/**
 * **无障碍那两档必须真的压得过配色档——按层叠算，不是按"文件里写了"。**
 *
 * 出过的事：暗色档的选择器是 `html[data-glass='on'][data-scheme='dark']`（特异度
 * (0,2,1)），而文件末尾两个 `@media` 块里写的是 `html[data-glass='on']`（(0,1,1)）。
 * **媒体查询不加特异度**，排在后面也没用——暗色档重新声明过的每一个 token 都把
 * 无障碍那一份压掉了。后果最狠的一条是 `prefers-reduced-transparency: reduce` +
 * 暗色：模糊关掉了、透明度留着，壁纸花纹不经模糊直接压在文字底下。一个明确要求
 * "少透明"的用户拿到的可读性**比默认更差**。
 *
 * 旧那条审计（`glass-tokens.test.ts` 里"亮暗两套都在"）测不出这一条：它比对两个
 * 声明块的字面值，一个字都没算层叠。所以断言挪到这一层——**给定一组根属性 + 一组
 * 生效的媒体条件，某个 token 最终由哪条规则给出**。
 *
 * 判据是"赢的是哪一条规则"，不是色值：色值该长什么样得靠眼睛，而"无障碍有没有被
 * 压掉"是纯结构问题，正好是机器判得了的那一半。这条审计守不住的东西写在
 * `css-cascade.ts` 的头部——最要紧的一条是：**它不是浏览器**。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { matchesRoot, parseCss, winnerOf, type CssDeclaration } from './css-cascade.js';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tokens = parseCss(readFileSync(path.join(srcDir, 'tokens.css'), 'utf8'));

const REDUCED_TRANSPARENCY = '(prefers-reduced-transparency: reduce)';
const MORE_CONTRAST = '(prefers-contrast: more)';

/** 一台机器的当下：根节点上挂着什么、哪些媒体条件为真。 */
interface Environment {
  readonly attributes: Readonly<Record<string, string>>;
  readonly media: readonly string[];
}

function resolve(property: string, environment: Environment): CssDeclaration | undefined {
  const candidates = tokens.declarations.filter(
    (declaration) =>
      declaration.property === property &&
      matchesRoot(declaration.selector, environment.attributes) &&
      declaration.media.every((condition) => environment.media.includes(condition)),
  );
  return winnerOf(candidates, tokens.layers);
}

/** 某个媒体条件下声明过的所有 token（就是"这一档想改的东西"）。 */
function declaredUnder(condition: string): readonly string[] {
  return [
    ...new Set(
      tokens.declarations
        .filter(
          (declaration) =>
            declaration.media.includes(condition) && declaration.property.startsWith('--glass-'),
        )
        .map((declaration) => declaration.property),
    ),
  ];
}

const GLASS_ON = { 'data-glass': 'on' } as const;
const GLASS_ON_DARK = { 'data-glass': 'on', 'data-scheme': 'dark' } as const;

describe('玻璃 token 的层叠', () => {
  it('两个无障碍档都不是空的——不然下面几条会变成同义反复', () => {
    expect(declaredUnder(REDUCED_TRANSPARENCY).length).toBeGreaterThan(0);
    expect(declaredUnder(MORE_CONTRAST).length).toBeGreaterThan(0);
  });

  for (const condition of [REDUCED_TRANSPARENCY, MORE_CONTRAST]) {
    it(`${condition} 在暗色档下每一条都落得下来`, () => {
      const lost = declaredUnder(condition).filter((property) => {
        const won = resolve(property, { attributes: GLASS_ON_DARK, media: [condition] });
        return won === undefined || !won.media.includes(condition);
      });

      expect(lost).toEqual([]);
    });

    it(`${condition} 在亮色档下每一条都落得下来`, () => {
      const lost = declaredUnder(condition).filter((property) => {
        const won = resolve(property, { attributes: GLASS_ON, media: [condition] });
        return won === undefined || !won.media.includes(condition);
      });

      expect(lost).toEqual([]);
    });
  }

  /*
   * 反向的一条：没开无障碍时，暗色档必须照常赢过亮色档。少了它，上面几条可以靠
   * "把暗色档删光"通过——那当然不是修好，是把另一半砸了。
   */
  it('没开无障碍时暗色档照常压过亮色档', () => {
    const darkOnly = tokens.declarations.filter(
      (declaration) =>
        declaration.selector === "html[data-glass='on'][data-scheme='dark']" &&
        declaration.property.startsWith('--glass-'),
    );

    expect(darkOnly.length).toBeGreaterThan(0);
    const lost = darkOnly
      .map((declaration) => declaration.property)
      .filter((property) => {
        const won = resolve(property, { attributes: GLASS_ON_DARK, media: [] });
        return won?.selector !== "html[data-glass='on'][data-scheme='dark']";
      });

    expect(lost).toEqual([]);
  });

  /*
   * "少透明"这一档的落点：**撤掉 backdrop 本身，不是把半径调成 0**。
   * `blur(0px)` 照样让引擎为每一面开合成层、每帧重采一次背景，换来的是一张与原图
   * 逐像素相同的位图——既没省下开销，也没减少透明。
   */
  it('少透明档下 backdrop 是 none，不是 0 半径的模糊', () => {
    for (const attributes of [GLASS_ON, GLASS_ON_DARK]) {
      for (const property of ['--glass-backdrop', '--glass-backdrop-thick', '--glass-refraction']) {
        const won = resolve(property, { attributes, media: [REDUCED_TRANSPARENCY] });
        expect({ property, value: won?.value }).toEqual({ property, value: 'none' });
      }
    }
  });
});
