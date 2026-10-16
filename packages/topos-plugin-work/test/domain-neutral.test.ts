/**
 * **工作项这个包自带的两节提示词也得领域无关，且不许夹带内部词。**
 *
 * 为什么新立一份而不是"进现有用例"：另外几份（core 的 `BUILTIN_PROMPTS_DIR`、
 * `@topos/plugin-skill` 的 `BUILTIN_SKILLS_DIR`、`@topos/plugin-wiki` 的 `wikiPromptDir()`、
 * `@topos/plugin-automation` 的 `AUTOMATION_PROMPTS_DIR`、`@topos/plugin-team` 的
 * `TEAM_PROMPTS_DIR`、`@topos/cli` 的 `srcRoot`）各自硬绑在本包的目录常量上，没有一份是
 * 跨包扫描的形态；vitest 按包跑、测试 import 走 `@/` 别名，跨包读别人的目录常量本身违反
 * 包边界。词表从既有那几份逐条搬来。
 *
 * ## 比另外几份多出来的两张表
 *
 * `topos-prompt-hygiene-and-web-access` 那次审查的结论之一是：注释里的设计论证被原样写给了
 * 模型（「装配」「宿主」「这不是限制没做好」「没有任何机制拦着你」）。那些词只有开发者才有
 * 上下文，对模型是噪音。design §1.5 把这张词表列成了内部词闸；本文件在本包的提示词节与
 * 工具描述上先把它守住。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORK_PROMPTS_DIR } from '@/runtime';
import { createWorkTools } from '@/tools';
import type { WorkStore } from '@/types';

/**
 * **与 `@topos/plugin-team` 的 `test/domain-neutral.test.ts` 逐字同源**，而那一份又与
 * `@topos/plugin-automation`、`@topos/plugin-wiki`、`@topos/core` 的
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
 * 只有开发者才有上下文的词。**与 design §1.5 的内部词闸同一张表**：出现在模型可见文本里
 * 的每一个，都是一段注释被误写进了提示词。
 *
 * 与事实源同一张表（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`），本包没有追加。
 */
const INTERNAL_JARGON: readonly string[] = INTERNAL_JARGON_WORDS;

/**
 * 反驳句式：对一个模型根本没提出的质疑作辩解（「这不是 X，是 Y」「没有任何东西会提醒你」）。
 * 规则留、叙事删——判据是删掉这句之后模型的下一步不会不同。
 */
const REBUTTAL_PATTERNS: readonly RegExp[] = [
  /这不是[^。\n]{0,30}?[，,]\s*(?:是|而是)/,
  /没有任何(?:机制|东西|一处)/,
  /不会有任何一处/,
  /不是[^。\n]{0,12}?没(?:做好|配好|配对)/,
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

function hitsOf(name: string, text: string, words: readonly string[]): readonly string[] {
  const lowered = text.toLowerCase();
  return words.filter((word) => lowered.includes(word)).map((word) => `${name}: ${word}`);
}

function rebuttalsOf(name: string, text: string): readonly string[] {
  return REBUTTAL_PATTERNS.filter((pattern) => pattern.test(text)).map(
    (pattern) => `${name}: ${pattern.source}`,
  );
}

/** 只读 schema，碰存储就是错的。 */
const NEVER_TOUCHED: WorkStore = {
  load(): never {
    throw new Error('只读 schema 时不该碰存储');
  },
  apply(): never {
    throw new Error('只读 schema 时不该碰存储');
  },
};

/** 一份 schema 里模型读得到的全部文字：工具描述 + 每一格的说明，逐层取。 */
function modelTextOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return '';
  }
  return Object.entries(value as Record<string, unknown>)
    .map(([key, nested]) =>
      key === 'description' && typeof nested === 'string' ? nested : modelTextOf(nested),
    )
    .join('\n');
}

describe('本包自带的提示词节领域无关、不夹带内部词', () => {
  it('有内容——一个空目录会让下面几条恒绿', async () => {
    expect((await markdownUnder(WORK_PROMPTS_DIR)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', async () => {
    const sections = await markdownUnder(WORK_PROMPTS_DIR);

    expect(sections.flatMap((one) => hitsOf(one.name, one.text, DOMAIN_WORDS))).toEqual([]);
  });

  it('不出现只有开发者才有上下文的内部词', async () => {
    const sections = await markdownUnder(WORK_PROMPTS_DIR);

    expect(sections.flatMap((one) => hitsOf(one.name, one.text, INTERNAL_JARGON))).toEqual([]);
  });

  it('不出现对模型辩解的反驳句式', async () => {
    const sections = await markdownUnder(WORK_PROMPTS_DIR);

    expect(sections.flatMap((one) => rebuttalsOf(one.name, one.text))).toEqual([]);
  });

  /**
   * **体量闸。** 这一节每一轮请求都发；审查基线是 2,709 字节，裁决是压到七成以内。
   * 上限钉在 1,900：高于 2,709 × 0.7 = 1,896 一点点，给标点留余地，不给段落留余地。
   */
  it('工作项那一节不超过 1,900 字节', async () => {
    const text = await readFile(path.join(WORK_PROMPTS_DIR, '50-work.md'), 'utf8');

    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(1900);
  });
});

describe('工具描述与入参说明不夹带内部词', () => {
  it('四件工具的描述与每一格的说明里，一个内部词、一个反驳句式都没有', () => {
    const tools = createWorkTools({ store: NEVER_TOUCHED, assignees: [] });

    const offenders = tools.flatMap((tool) => {
      const text = `${tool.description}\n${modelTextOf(tool.inputSchema)}`;
      return [...hitsOf(tool.name, text, INTERNAL_JARGON), ...rebuttalsOf(tool.name, text)];
    });

    expect(tools.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
