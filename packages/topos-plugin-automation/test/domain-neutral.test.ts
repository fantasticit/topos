/**
 * **第六个面：定时任务这个包自带的提示词节也得领域无关。**
 *
 * CLAUDE.md 那张表此前是「五个面、六份用例」，本文件把它变成第六个面。为什么必须
 * 新立一份而不是"进现有用例"：那五份**各自硬绑在本包的目录常量上**（core 的
 * `BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR`、`@topos/plugin-skill` 的
 * `BUILTIN_SKILLS_DIR`、`@topos/plugin-wiki` 的 `wikiPromptDir()`、`@topos/cli` 的
 * `srcRoot`），没有任何一份是跨包扫描的形态；而 vitest 按包跑、测试 import 走 `@/`
 * 别名，跨包去读别人的目录常量本身违反包边界。`@topos/plugin-wiki` 那一份的文件头
 * 写着它从 core 那份逐条搬来，一个字没改——本仓每次给一个包加内置资产都是这么办的，
 * 这份也一样。
 *
 * ## 扫的是哪一块，以及为什么只有这一块
 *
 * **本包的提示词节**（`AUTOMATION_PROMPTS_DIR` 整棵，含子目录）——标志一开它每一轮
 * 都进系统提示词，一个业务词进去就是把宿主的领域塞进了运行时。
 *
 * `src/` 不在扫描范围里，与另外五个面一致：那五份扫的都是**资产**（提示词、专家、
 * 技能），源码那一条只有 `@topos/cli` 有，而它守的是"整棵源码树"那个完全不同的主张。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { AUTOMATION_PROMPTS_DIR } from '@/node/prompts';

/**
 * **与 `@topos/plugin-wiki` 的 `test/domain-neutral.test.ts` 逐字同源**，而那一份又与
 * `@topos/core` 的 `test/composition/prompt-audits.test.ts` 逐字同源。
 *
 * 取那一份而不是资产那两份的短表（9 个词），理由是本文件扫的就是提示词节，
 * 而那一份守的正是提示词节——同一种东西按同一把尺子量。另外三份是它的子集，
 * 唯一的例外是 `@topos/cli` 那份里的 `powerpoint`（`ppt` 不是它的子串），
 * 因此单独补在末尾并注明出处。**不要往这张表上加自己想出来的词**：
 * 它是"这批代码来自哪个宿主业务"的历史记录，不是一张通用敏感词表。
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
 * **第二张表：只有开发者才有上下文的词，以及替设计辩护的句式。**
 *
 * 词表取自 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §1.5 那条
 * 内部词闸（装配、宿主、接缝……）。模型可见文本只写现状与动作；理由、变迁、对开发者的
 * 辩解一律留在注释与 change 里。这张表与上面那张判的不是同一件事，所以分开：那一张问
 * "这批文本来自哪个宿主业务"，这一张问"这句话是写给模型还是写给评审的"。
 *
 * 事实源 + 本包追加的显式并集；事实源见 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。
 */
const INTERNAL_WORDS: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  // 本包追加
  '没有任何东西',
];

function internalHits(name: string, text: string): readonly string[] {
  return INTERNAL_WORDS.filter((word) => text.includes(word)).map((word) => `${name}: ${word}`);
}

describe('本包自带的提示词节领域无关', () => {
  /**
   * **一条扫不到任何东西的扫描与不存在没有区别。**
   *
   * 少了这条，有人把 `prompts/` 挪走、或者上面那个遍历写坏返回空数组，下面那条照样
   * 绿。`@topos/plugin-wiki` 那份与 core 的 `browser-safe-entries.test.ts` 都带着
   * 同一条自我保护，理由一样。
   */
  it('有内容——一个空目录会让下面那条恒绿', async () => {
    expect((await markdownUnder(AUTOMATION_PROMPTS_DIR)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', async () => {
    const sections = await markdownUnder(AUTOMATION_PROMPTS_DIR);

    expect(sections.flatMap((one) => domainHits(one.name, one.text))).toEqual([]);
  });

  it('不出现内部词与替设计辩护的句式', async () => {
    const sections = await markdownUnder(AUTOMATION_PROMPTS_DIR);

    expect(sections.flatMap((one) => internalHits(one.name, one.text))).toEqual([]);
  });
});
