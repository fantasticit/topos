'use strict';

/**
 * 「样式里不许写死主题该管的东西」这条的**检测逻辑**，与规则本身分开。
 *
 * 分开的理由与 `placeholder-patterns.cjs` 一样：正则集中一处，规则那边只管报。
 * 将来若要再加一条脚本入口（像 `check-no-placeholder.mjs` 那样），它引这里，
 * 而不是抄一份必然漂移的正则。
 *
 * ## 本轮收了哪两条，为什么不多不少
 *
 * | 收 | 因为 |
 * | --- | --- |
 * | `font-family` 写字面量 | 这一轮刚把 22 处一模一样的等宽字体栈收敛成 `--font-mono`。没有机检的话，下一个写代码块的人照抄一遍，而一屏里两种等宽字体没有任何东西会红 |
 * | `font-size` 写绝对单位 | 上一轮把 167 处写死的 `font-size: Npx` 清光了，靠的是一次性清理。整屏字号跟着设置里那一格变，全靠「没人再写死一个 px」这条纪律 |
 *
 * **颜色这一条本轮不收**，如实说明理由：`control/rules/frontend-theming.md` 禁的是「未经
 * 主题判断的颜色字面量」，而本仓的样式里有大量**合法**的字面量——`hsl(0 0% 100% / 0.5)`
 * 那种在集中主题定义（`tokens.css` / `glass-surfaces.css`）里的材料参数、以及各处
 * `hsl(var(--foreground) / 0.07)` 这类以 token 为基的透明度。一条会误报几百次的规则
 * 上线第一天就会被 `eslint-disable` 淹掉，那比没有更糟。
 *
 * **它是一笔明知的欠账，就写在这里**：颜色那一条要单独一刀，做法是「只拦不以
 * `var(--` 开头的 `hsl()` / `rgb()` / `#hex`，并把 `tokens.css` 与 `glass-surfaces.css`
 * 整个排掉」，外加一张按文件的存量豁免表。没做，不假装做了。
 */

/** 相对单位与关键字：它们跟着 `--type-size` 那个基准走，是**对的**写法。 */
const RELATIVE_FONT_SIZE =
  /^(?:[\d.]+(?:r?em|%|ex|ch)|inherit|initial|unset|revert|smaller|larger|var\(|calc\()/i;

/** 绝对单位。写死一个就等于把那块文字从「跟着设置走」里摘出去。 */
const ABSOLUTE_FONT_SIZE = /^[\d.]+(?:px|pt|pc|cm|mm|in|q)\b/i;

/** `font-family` 唯一允许的几种写法：token、继承、以及显式重置。 */
const ALLOWED_FONT_FAMILY = /^(?:var\(|inherit|initial|unset|revert)/i;

/**
 * 一条声明。**只认 `property: value;` 这一种形态**——`@media` / 选择器 / 注释都不看，
 * 因为要拦的两条只可能出现在声明里。
 *
 * 自定义属性（`--font-mono: ...`）天然不匹配：`property` 那一段不许以 `-` 开头。
 * 这正是「token 的定义处」与「消费处」的分界，不必再写一条例外。
 */
const DECLARATION = /(^|[;{}])\s*(font-family|font-size)\s*:\s*([^;}]+)/gi;

/** 注释里常写着反例（本文件自己就是），扫之前必须去掉，否则全是误报。 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * 扫一段 CSS，交出每一处违规的**偏移量**与说法。
 *
 * 偏移量而不是行列：换算那件事由解析器那一侧统一做（`css-parser.cjs`），
 * 两处各算一遍必然在某个换行符上分岔。
 */
function scanCss(text) {
  const source = stripComments(text);
  const hits = [];
  DECLARATION.lastIndex = 0;
  let match = DECLARATION.exec(source);
  while (match !== null) {
    const property = match[2].toLowerCase();
    const raw = match[3].trim();
    const index = match.index + match[0].indexOf(match[2]);
    const problem = property === 'font-family' ? familyProblem(raw) : sizeProblem(raw);
    if (problem !== undefined) {
      hits.push({ index, property, value: raw, hint: problem });
    }
    match = DECLARATION.exec(source);
  }
  return hits;
}

function familyProblem(value) {
  if (ALLOWED_FONT_FAMILY.test(value)) {
    return undefined;
  }
  return '改成 var(--font)（正文）或 var(--font-mono)（等宽）。字体栈只有一处定义，写死一份就换不动了';
}

function sizeProblem(value) {
  if (RELATIVE_FONT_SIZE.test(value) || !ABSOLUTE_FONT_SIZE.test(value)) {
    return undefined;
  }
  return '改成 var(--fs-*) 那张档位表里的一档。写死一个绝对值，这块文字就不再跟着设置里的「文字大小」变';
}

module.exports = { scanCss, stripComments };
