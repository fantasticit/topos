/**
 * **本包自带的提示词节也得领域无关，且不许把开发者的话写给模型。**
 *
 * 为什么新立一份而不是"进现有用例"：另外几份**各自硬绑在自己那个包的目录常量上**
 * （core 的 `BUILTIN_PROMPTS_DIR`、`@topos/plugin-team` 的 `TEAM_PROMPTS_DIR`……），
 * 没有任何一份是跨包扫描的形态；而 vitest 按包跑、测试 import 走 `@/` 别名，
 * 跨包去读别人的目录常量本身违反包边界。
 *
 * 扫的是 **`SUBAGENT_PROMPTS_DIR` 整棵**——标志一开它每一轮都进系统提示词。
 * `src/` 不在扫描范围里，与另外几面一致：它们扫的都是**资产**。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { SUBAGENT_PROMPTS_DIR } from '@/runtime';

/**
 * **与 `@topos/plugin-team` 的 `test/domain-neutral.test.ts` 逐字同源**，
 * 而那一份又与 `@topos/plugin-automation`、`@topos/plugin-wiki` 的、`@topos/core` 的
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

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * **开发者才有上下文的词与反驳句式**，模型可见文本里一个都不许出现
 * （`openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §一 原则 2 与 §1.5 的词表）。
 *
 * 前半是内部词：它们描述的是「这份文本是怎么装出来的」，模型据此做不出任何不同的
 * 下一步；后半是对开发者的辩解与变迁叙事——「这不是遗漏」说给的是读代码的人。
 * `部署` 与 `运行时` 是本包那一节自己吃过的亏（「这次部署可能要求…」「由运行时安排」）。
 *
 * 事实源 + 本包追加的显式并集；事实源见 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。
 */
const INTERNAL_WORDS: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  // 本包追加
  '部署',
  '运行时',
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

function hitsOf(words: readonly string[], name: string, text: string): readonly string[] {
  const lowered = text.toLowerCase();
  return words.filter((word) => lowered.includes(word)).map((word) => `${name}: ${word}`);
}

describe('本包自带的提示词节领域无关、不带开发者上下文', () => {
  /**
   * **一条扫不到任何东西的扫描与不存在没有区别。**
   *
   * 少了这条，有人把 `prompts/` 挪走、或者上面那个遍历写坏返回空数组，下面两条照样绿。
   */
  it('有内容——一个空目录会让下面两条恒绿', async () => {
    expect((await markdownUnder(SUBAGENT_PROMPTS_DIR)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', async () => {
    const sections = await markdownUnder(SUBAGENT_PROMPTS_DIR);

    expect(sections.flatMap((one) => hitsOf(DOMAIN_WORDS, one.name, one.text))).toEqual([]);
  });

  it('不出现内部词与对开发者的反驳句式', async () => {
    const sections = await markdownUnder(SUBAGENT_PROMPTS_DIR);

    expect(sections.flatMap((one) => hitsOf(INTERNAL_WORDS, one.name, one.text))).toEqual([]);
  });
});
