'use strict';

/**
 * 提示词节的**文风门禁**词表与加粗密度上限（唯一事实源）。
 *
 * 与 `internal-jargon-patterns.cjs` 同一形态：md 不是 ESLint 的对象，由各处 vitest 用例经
 * `createRequire(...)('eslint-plugin-topos/prompt-copy-patterns.cjs')` 取这一份，不各抄一张表。
 * 消费方：
 *  - `@topos/core` 的 `test/composition/prompt-copy-discipline.test.ts`（核心节与运行时清单的读法）；
 *  - `@topos/host` 的 `test/prompt-copy-discipline.test.ts`（人格节与生成的称呼节）；
 *  - `@topos/plugin-acceptance` 的 `test/prompt/prompt-copy-discipline.test.ts`（按 manifest 枚举全部
 *    插件的 `prompts/`，并对全体节算合计密度）。
 *
 * 裁决见 `openspec/changes/topos-prompt-copy-discipline/proposal.md`：提示词文风会被模型照搬到对
 * 用户的回复里，口语与满篇加粗都会外溢。
 *
 * ## 词表出处
 *
 * 2026-10-17 提示词审计（main @ 3ccaff74e）列出的口语词逐条搬入；「补充」一栏是同一次改写中从旧文
 * 里一并清掉的同类说法，以及 `control/rules/user-facing-copy.md` 术语表「不要写」一列里的口语。
 * 词按子串匹配，个别词另带排除规则（见 {@link COLLOQUIAL_EXCLUSIONS}）；一个词要进要出，改这一处。
 */
const COLLOQUIAL_WORDS = Object.freeze([
  // 审计原表
  '摊开',
  '拍板',
  '话头',
  '交差',
  '接着推',
  '对上号',
  '灌进',
  '端到',
  '露出来',
  '凑时间',
  '空转',
  '多花钱',
  '比没有更坏',
  '你独占',
  '非得',
  '握着',
  '一个字都',
  '干活',
  '派活',
  '的活',
  // 补充：同一次改写清掉的同类说法
  '拿不准',
  '盯着',
  '收场',
  '叫醒',
  '跑起来',
  '手艺',
  '费劲',
  '白跑',
  '撞墙',
  // 补充：`control/rules/user-facing-copy.md` 术语表「不要写」一列
  '跑活',
  '搞定',
  '挂了',
  '崩了',
  '拨一下',
]);

/**
 * 子串会误伤正当书面语的词：命中处紧随其后的字落在这里就不算。
 *
 * 「的活」要抓的是「这件事的活」「手上的活」，而「的活动」「的活跃」「的活力」「的活泼」
 * 「的活性」「的活页」「的活化」是普通书面语。
 */
const COLLOQUIAL_EXCLUSIONS = Object.freeze({
  的活: /^[动跃力泼性页化]/u,
});

/**
 * 单节加粗上限：正文每 1000 字符不超过这么多处，按节长向上取整（再短的节也允许 1 处）。
 *
 * 改写后单节最高的是产物节（约 590 字符 2 处，折合 3.4 处 / 千字符）与称呼节（1 处，名字本身
 * 必须逐字照用）。取 4 留出余量；改写前的 20-tools（261 字符 6 处）、40-safety（307 字符 6 处）、
 * 64-team-admin（669 字符 8 处）都过不了这一条。
 */
const BOLD_PER_KILO_CHARS = 4;

/**
 * 一组节合计的加粗上限：全部正文每 1000 字符不超过这么多处。
 *
 * 改写后全体节合计 3 处、约 9 千字符（0.3 处 / 千字符）；改写前是 51 处 / 1 万字符（5 处 / 千字符）。
 * 取 1 留出三倍余量，挡的是逐节都没越线、整体却慢慢加回去的那种回潮。
 */
const BOLD_TOTAL_PER_KILO_CHARS = 1;

const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/u;
const BOLD = /\*\*[^*\n]+?\*\*/gu;
const FENCED_CODE = /^```[^\n]*\n[\s\S]*?^```[ \t]*$/gmu;
const INLINE_CODE = /`[^`\n]*`/gu;

/** 去掉 frontmatter 后的正文（首尾空白不计）。 */
function sectionBodyOf(text) {
  return text.replace(FRONTMATTER, '').trim();
}

/** 正文的字符数，按码点计。 */
function charCountOf(body) {
  return [...body].length;
}

/**
 * 正文里的加粗处数。**先剥掉代码块与行内代码**：代码里的 `**`（指数运算、glob 通配）
 * 不是 markdown 加粗。剥行内代码不影响「加粗里套着行内代码」的计数——外层两对 `**` 仍在。
 */
function boldCountOf(body) {
  const prose = body.replace(FENCED_CODE, '').replace(INLINE_CODE, '');
  return (prose.match(BOLD) ?? []).length;
}

/** 一节正文允许的加粗处数。 */
function boldBudgetOf(body) {
  return Math.max(1, Math.ceil((charCountOf(body) * BOLD_PER_KILO_CHARS) / 1000));
}

/**
 * 扫描一段文本，返回全部口语词命中（同一个词出现几次报几次，位置按字符偏移）。
 * @param {string} text
 * @returns {{ index: number, word: string }[]}
 */
function scanColloquial(text) {
  const hits = [];
  for (const word of COLLOQUIAL_WORDS) {
    const exclusion = COLLOQUIAL_EXCLUSIONS[word];
    let from = text.indexOf(word);
    while (from !== -1) {
      const after = text.slice(from + word.length);
      if (exclusion === undefined || !exclusion.test(after)) {
        hits.push({ index: from, word });
      }
      from = text.indexOf(word, from + word.length);
    }
  }
  return hits.sort((left, right) => left.index - right.index);
}

module.exports = {
  BOLD_PER_KILO_CHARS,
  BOLD_TOTAL_PER_KILO_CHARS,
  COLLOQUIAL_EXCLUSIONS,
  COLLOQUIAL_WORDS,
  boldBudgetOf,
  boldCountOf,
  charCountOf,
  scanColloquial,
  sectionBodyOf,
};
