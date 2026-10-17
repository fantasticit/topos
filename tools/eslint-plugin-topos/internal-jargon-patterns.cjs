'use strict';

/**
 * 模型可见文本里的**内部词**词表（唯一事实源）。
 *
 * 被三类消费方共用，避免词表各抄一份而漂移：
 *  - ESLint 规则 `topos/no-internal-jargon-in-model-text`（扫 `description:` 与
 *    `toolFailure(` 第二个实参的字面量，`src/**`）；
 *  - 验收包的装配矩阵用例（`packages/topos-plugin-acceptance/test/prompt/assembly-matrix.test.ts`，
 *    扫 `prompts/*.md` 的正文——
 *    md 不是 ESLint 的对象，由 vitest 用例承担）；
 *  - 各包自己的提示词卫生 / 领域无关用例（`test/*domain-neutral*`、`test/*hygiene*` 等）。
 *    vitest 按包跑、测试不得跨包读目录常量，所以它们经
 *    `createRequire(...)('eslint-plugin-topos/internal-jargon-patterns.cjs')` 取这一张表，
 *    包特有的追加词写成「本表 + 本包追加」的显式并集，不再手抄本表。
 *
 * 裁决见 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §一 原则 2：
 * 模型可见文本只写现状与动作，不写理由、不写变迁、不写对开发者的辩解、不写内部词。
 * 词表分三类：
 *  1. 工程内部概念（装配 / 宿主 / 接缝 / 本项目 / 本进程）——模型没有这些上下文；
 *  2. 对开发者的辩解（这不是遗漏 / 这不是限制 / 没有任何机制）——删掉之后模型下一步不变；
 *  3. 变迁叙事（从前 / 以前 / 至今仍 / 曾经）与第三人称谈模型（模型最容易 / 别让模型）。
 *
 * **本表只放平台词，一张。** 插件自己的内部词（术语表里「不要写」那一列）住在各插件 manifest 的
 * `toposPlugin.declares.internalTerms`，不往这里加；`@topos/plugin-acceptance` 的
 * `test/prompt/platform-plugin-neutral.test.ts` 守着两边不相交、平台资产里不出现插件声明过的词。
 *
 * 词表**住在这里，不是每包一份**：某个词要进要出，改这一处，两边同时生效。
 */
const INTERNAL_JARGON_WORDS = Object.freeze([
  '装配',
  '宿主',
  '接缝',
  '本项目',
  '本进程',
  '这不是遗漏',
  '这不是限制',
  '没有任何机制',
  '从前',
  '以前',
  '至今仍',
  '曾经',
  '模型最容易',
  '别让模型',
]);

/**
 * 扫描一段文本，返回全部命中（同一个词出现几次报几次，位置按字符偏移）。
 * @param {string} text
 * @returns {{ index: number, word: string }[]}
 */
function scanJargon(text) {
  const hits = [];
  for (const word of INTERNAL_JARGON_WORDS) {
    let from = text.indexOf(word);
    while (from !== -1) {
      hits.push({ index: from, word });
      from = text.indexOf(word, from + word.length);
    }
  }
  return hits.sort((left, right) => left.index - right.index);
}

module.exports = { INTERNAL_JARGON_WORDS, scanJargon };
