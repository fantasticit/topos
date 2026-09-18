/**
 * **给那个求值器自己上用例。**
 *
 * `hero-geometry.ts` 是 `hero-composition.test.ts` 的预言机：它把 `tokens.css` 里那条
 * `background-position` 读出来再算一遍。预言机算错的代价比被测代码算错更贵——它会
 * **把不存在的产品缺陷报成真的**，而且没有第二道防线。这一组就是那道防线。
 *
 * 这里盯住的是**指数写法**。它不是一条假想的输入：`appearance.ts` 写 `--hero-focus-x`
 * 走的是 `String(...)`，而 `String` 对绝对值小于 `1e-6` 的数就会吐科学计数法
 *（`String(5e-7) === '5e-7'`），于是这条路径在产品里真的会产生带 `e` 的值。
 *
 * **CSS 认这种写法**：`<number>` 的文法本来就含可选的指数部分。同目录下的
 * `hero-geometry.browser.test.ts` 用真 Chromium 对账这一条，所以本文件里那几个期望值
 * 不是凭空钉的。本文件自己跑在 jsdom 上，而 jsdom 不解 `calc()`——这是它的限度。
 */
import { describe, expect, it } from 'vitest';

import { positionOf } from './hero-geometry.js';

describe('位置求值器认得指数写法', () => {
  /*
   * 这一条正是把假阳性挡在外面的那条：`5e-7` 被切成 `5` `-` `7` 时，求值器算出的是
   * 一个「无单位的 5 减去 700%」，于是抛「位置里剩了一个无单位的数」——读起来像
   * 「浏览器不认科学计数法」，而两个引擎都认。
   */
  it('负指数不被当成减法', () => {
    const position = positionOf('calc(5e-7 * 100%) calc(0.5 * 100%)');

    // 读成减法会得到 `5 - 700%` 并当场抛，所以这里断的是「算出来是个极小的正百分比」。
    expect(position.x.percent).toBeCloseTo(5e-5, 12);
    expect(position.x.px).toBe(0);
    expect(position.y).toEqual({ percent: 50, px: 0 });
  });

  it('大写 E、正号指数、整数指数都认', () => {
    expect(positionOf('calc(1E3 * 1%) calc(2.5e+2 * 1%)')).toEqual({
      x: { percent: 1000, px: 0 },
      y: { percent: 250, px: 0 },
    });
  });

  it('指数跟在单位前面也认', () => {
    expect(positionOf('calc(2e1% + 1.5e1px) calc(5e-1 * 100%)')).toEqual({
      x: { percent: 20, px: 15 },
      y: { percent: 50, px: 0 },
    });
  });

  /*
   * 指数之后仍然要做真正的加减：认了 `e` 却把后面那个减号也吞掉，同样是错的，
   * 只是错得更安静。
   */
  it('指数后面的减号仍然是减法', () => {
    expect(positionOf('calc(1e2% - 2e1%) center')).toEqual({
      x: { percent: 80, px: 0 },
      y: { percent: 50, px: 0 },
    });
  });

  /*
   * 两种写法**逐位相同**——这正是真浏览器给出的结论（见同目录的 `.browser.test.ts`）。
   * 断成「相等」而不是各钉一个字面量，是因为 `5e-7` 与 `0.0000005` 本来就是同一个
   * 双精度数，而 `× 100` 之后的最后一位由乘法决定，不该在用例里手抄。
   */
  it('指数写法与小数写法算出同一个数', () => {
    expect(positionOf('calc(5e-7 * 100%) center')).toEqual(
      positionOf('calc(0.0000005 * 100%) center'),
    );
  });

  /*
   * `var()` 那一步是纯文本替换，指数写法要能穿过去——产品里正是这条路：
   * `appearance.ts` 把 `String(5e-7)` 写进 `--hero-focus-x`，样式表那条 calc 再引用它。
   */
  it('从自定义属性代换进来的指数写法照样算得出', () => {
    const position = positionOf(
      'calc(var(--hero-focus-x) * 100%) calc(var(--hero-focus-y) * 100%)',
      { '--hero-focus-x': String(5e-7), '--hero-focus-y': '0.46' },
    );

    expect(String(5e-7)).toBe('5e-7');
    expect(position.x.percent).toBeCloseTo(5e-5, 12);
    expect(position.y).toEqual({ percent: 46, px: 0 });
  });
});
