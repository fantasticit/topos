'use strict';

/**
 * 一个**只为把 CSS 交给 ESLint 看一眼**而存在的解析器。
 *
 * ## 为什么需要它
 *
 * `control/rules/frontend-theming.md` 第 5 节那几条硬规则（颜色只能来自集中 token）
 * **一条机检都没有**——那份文件第 6 节自陈落地方式是「改样式的 PR 必跑」的两条
 * grep，全靠人记得跑。而这一轮把 22 处写死的等宽字体栈收敛成一个 token 之后，
 * 防它长回来的东西同样是零：`tokens.css` 顶上那段「此前有 167 处写死的 font-size」
 * 靠的是一次性的清理，没有任何机器守着。
 *
 * 违规住在 `.css` 里，而 ESLint 只认 JavaScript 的 AST。两条路：
 *
 *  1. 再写一个独立脚本（像 `check-no-placeholder.mjs`）——但那样同一类护栏就有了
 *     两套触发方式，而编辑器里的即时反馈只有 ESLint 那一套；
 *  2. 给 `.css` 装一个解析器，让它走**已经存在的**那条链（编辑器、`pnpm lint`、
 *     lint-staged、`verify-files.mjs`），一处都不用改。
 *
 * 选 2。代价就是这个文件。
 *
 * ## 它刻意**不**解析 CSS
 *
 * 交出去的是一个**空的 `Program`**：没有 body、没有 token。规则拿到的是原文
 * （`context.sourceCode.getText()`），自己按行扫。
 *
 * 这不是偷懒，是把爆炸半径压到最小：真解析一遍 CSS 就得引一个 CSS 解析器，
 * 而那份 AST 会被下一个人当成契约，然后规则开始依赖它的形状。更要紧的是——
 * **body 是空的，于是共享基座里那些基于 AST 的规则在 `.css` 上一条都不会触发**，
 * 不会因为多 lint 了几个文件就冒出一堆莫名其妙的报错。
 *
 * 唯一要在包配置里额外关掉的是 `max-lines`：那一条数的是行数，不看 AST。
 */

/** 位置信息里那个「一行有多长」的表，用于把偏移量换算成行列。 */
function lineStartsOf(code) {
  const starts = [0];
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

/** 偏移量 → `{ line, column }`（ESLint 的行从 1 起、列从 0 起）。 */
function positionAt(starts, index) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= index) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return { line: low + 1, column: index - starts[low] };
}

function parseForESLint(code) {
  const starts = lineStartsOf(code);
  const end = positionAt(starts, code.length);
  return {
    ast: {
      type: 'Program',
      body: [],
      sourceType: 'script',
      comments: [],
      tokens: [],
      range: [0, code.length],
      loc: { start: { line: 1, column: 0 }, end },
    },
    // 规则要靠它把自己算出来的偏移量换成行列。走 `parserServices` 而不是让每条
    // 规则各算一遍：换算逻辑只有一份，规则那边只管找违规在哪。
    services: { positionAt: (index) => positionAt(starts, index) },
    visitorKeys: { Program: ['body'] },
  };
}

module.exports = { parseForESLint, parse: (code) => parseForESLint(code).ast };
