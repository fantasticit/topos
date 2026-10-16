/**
 * **第七个面：团队这个包自带的两节提示词也得领域无关。**
 *
 * CLAUDE.md 那张表此前是「六个面、七份用例」，本文件把它变成第七个面。为什么必须
 * 新立一份而不是"进现有用例"：那六份**各自硬绑在本包的目录常量上**（core 的
 * `BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR`、`@topos/plugin-skill` 的
 * `BUILTIN_SKILLS_DIR`、`@topos/plugin-wiki` 的 `wikiPromptDir()`、
 * `@topos/plugin-automation` 的 `AUTOMATION_PROMPTS_DIR`、`@topos/cli` 的 `srcRoot`），
 * 没有任何一份是跨包扫描的形态；而 vitest 按包跑、测试 import 走 `@/` 别名，
 * 跨包去读别人的目录常量本身违反包边界。
 *
 * ## 扫的是哪一块，以及为什么只有这一块
 *
 * **本包的提示词节**（`TEAM_PROMPTS_DIR` 整棵）——标志一开它每一轮都进系统提示词，
 * 一个业务词进去就是把宿主的领域塞进了运行时。`src/` 不在扫描范围里，与另外六个面
 * 一致：它们扫的都是**资产**，源码那一条只有 `@topos/cli` 有，而它守的是"整棵源码树"
 * 那个完全不同的主张。
 *
 * **随仓预制的那些专家团（`@topos/experts`）不在此列**：那个包是照抄进来的第三方资产，
 * CLAUDE.md 明写着上面那几条跳闸用例一条都不扫它。这里扫的是**运行时自己说的话**。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { TEAM_PROMPTS_DIR } from '@/runtime';

/**
 * **与 `@topos/plugin-automation` 的 `test/domain-neutral.test.ts` 逐字同源**，
 * 而那一份又与 `@topos/plugin-wiki` 的、`@topos/core` 的
 * `test/composition/prompt-audits.test.ts` 逐字同源。
 *
 * **不要往这张表上加自己想出来的词**：它是"这批代码来自哪个宿主业务"的历史记录，
 * 不是一张通用敏感词表。
 */
const DOMAIN_WORDS = [
  'nslide',
  'ppt',
  'pptx',
  'ooxml',
  'slide',
  '幻灯',
  '演示文稿',
  '画布',
  'canvas',
  '母版',
  '版式',
  '形状',
  '图表',
  '动画',
  '编辑器',
  'workbuddy',
  'netdrive',
  '小程序',
  // 出自 `@topos/cli` 的 `test/package/layer-boundaries.test.ts`：上面那份没有它。
  'powerpoint',
];

/** 一棵目录下所有 `.md` 的文件名与正文。 */
async function markdownUnder(
  dir: string,
): Promise<readonly { readonly name: string; readonly text: string }[]> {
  const found: { name: string; text: string }[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await markdownUnder(target)));
      continue;
    }
    if (entry.name.endsWith('.md')) {
      found.push({ name: entry.name, text: await readFile(target, 'utf8') });
    }
  }
  return found;
}

function domainHits(name: string, text: string): readonly string[] {
  const lowered = text.toLowerCase();
  return DOMAIN_WORDS.filter((word) => lowered.includes(word)).map((word) => `${name}: ${word}`);
}

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * **写给开发者的话不进模型可见文本**（`openspec/changes/topos-prompt-hygiene-and-web-access`
 * design §一 原则 2：只写现状与动作，不写理由、变迁、对开发者的辩解、内部词）。
 *
 * 两类：内部词（装配 / 宿主 / 接缝 / 本项目 / 本进程，以及把读者叫成「模型」），与反驳
 * 句式（「这不是 X，是 Y」「没有任何机制…」「从前 / 以前 / 曾经」）。后者是审查里数出来的
 * 高频形态：节里出现 10 次「没有任何…」、7 份「这不是 X，是 Y」，全是叙事不是规则。
 *
 * 事实源 + 本包追加的显式并集；事实源见 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。
 */
const INTERNAL_WORDS: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  // 本包追加
  '模型',
];
const REBUTTAL_PATTERNS: readonly RegExp[] = [
  /这不是/u,
  /没有任何(?:机制|东西|一处)/u,
  /从前|以前|曾经|至今仍/u,
];

function internalHits(name: string, text: string): readonly string[] {
  return [
    ...INTERNAL_WORDS.filter((word) => text.includes(word)).map((word) => `${name}: ${word}`),
    ...REBUTTAL_PATTERNS.filter((pattern) => pattern.test(text)).map(
      (pattern) => `${name}: ${pattern.source}`,
    ),
  ];
}

describe('本包自带的提示词节领域无关', () => {
  /**
   * **一条扫不到任何东西的扫描与不存在没有区别。**
   *
   * 少了这条，有人把 `prompts/` 挪走、或者上面那个遍历写坏返回空数组，下面那条照样绿。
   * 另外几份都带着同一条自我保护，理由一样。
   */
  it('有内容——一个空目录会让下面那条恒绿', async () => {
    expect((await markdownUnder(TEAM_PROMPTS_DIR)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', async () => {
    const sections = await markdownUnder(TEAM_PROMPTS_DIR);

    expect(sections.flatMap((one) => domainHits(one.name, one.text))).toEqual([]);
  });

  it('不出现内部词与写给开发者的反驳句式', async () => {
    const sections = await markdownUnder(TEAM_PROMPTS_DIR);

    expect(sections.flatMap((one) => internalHits(one.name, one.text))).toEqual([]);
  });
});
