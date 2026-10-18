/**
 * **流程这个包自带的那一节提示词与三件工具的描述也得领域无关，且不许夹带内部词。**
 *
 * 为什么新立一份而不是"进现有用例"：另外几份（core 的 `BUILTIN_PROMPTS_DIR`、
 * `@topos/plugin-skill` 的 `BUILTIN_SKILLS_DIR`、`@topos/plugin-wiki` 的 `wikiPromptDir()`、
 * `@topos/plugin-automation` 的 `AUTOMATION_PROMPTS_DIR`、`@topos/plugin-team` 的
 * `TEAM_PROMPTS_DIR`、`@topos/plugin-work` 的 `WORK_PROMPTS_DIR`、`@topos/cli` 的 `srcRoot`）
 * 各自硬绑在本包的目录常量上，没有一份是跨包扫描的形态；vitest 按包跑、测试 import 走 `@/`
 * 别名，跨包读别人的目录常量本身违反包边界。词表从既有那几份逐条搬来。
 *
 * ## 比另外几份多出来的两张表
 *
 * `topos-prompt-hygiene-and-web-access` 那次审查的结论之一是：注释里的设计论证被原样写给了
 * 模型（「装配」「宿主」「不是提醒，是拦得住的规则」「不会有任何一处报错」）。那些话只有
 * 开发者才有上下文。design §1.5 把这张词表列成了内部词闸；本文件在本包的提示词节与工具
 * 描述上先把它守住。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { assemblePrompt, loadPromptSections, type PromptFileSystem } from '@topos/core';
import type { WorkStore } from '@topos/plugin-work';
import { describe, expect, it } from 'vitest';

import { WORKFLOW_CATALOG_PROMPT_FLAG, WORKFLOW_PROMPT_FLAG, workflowPromptVars } from '@/plugin';
import { WORKFLOW_TOOL_NAMES, createWorkflowTools } from '@/tools';
import { WORKFLOW_MARKERS, type WorkflowSource } from '@/types';
import { WORKFLOW_PROMPTS_DIR } from '@/node/prompts';

/**
 * **与 `@topos/plugin-work` 的 `test/domain-neutral.test.ts` 逐字同源**，而那一份又与
 * `@topos/plugin-team`、`@topos/plugin-automation`、`@topos/plugin-wiki`、`@topos/core` 的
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

/** 只有开发者才有上下文的词。 *
 * 与事实源同一张表（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`），本包没有追加。
 */
const INTERNAL_JARGON: readonly string[] = INTERNAL_JARGON_WORDS;

/**
 * 反驳句式：对一个模型根本没提出的质疑作辩解（「这不是 X，是 Y」「——不是提醒，是拦得住
 * 的规则」「不会有任何一处报错」）。规则留、叙事删。
 */
const REBUTTAL_PATTERNS: readonly RegExp[] = [
  /这不是[^。\n]{0,30}?[，,]\s*(?:是|而是)/,
  /[—-]{1,2}不是[^。\n]{0,20}?[，,]\s*是/,
  /没有任何(?:机制|东西|一处)/,
  /不会有任何一处/,
  /不是[^。\n]{0,12}?没(?:做好|配好|配对)/,
];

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

/** 只读描述，碰来源或存储都是错的。 */
const NEVER_TOUCHED: WorkflowSource = {
  list(): never {
    throw new Error('只读描述时不该碰来源');
  },
  load(): never {
    throw new Error('只读描述时不该碰来源');
  },
};
const NO_STORE: WorkStore = {
  load(): never {
    throw new Error('只读描述时不该碰存储');
  },
  apply(): never {
    throw new Error('只读描述时不该碰存储');
  },
};

function tools() {
  return createWorkflowTools({ source: NEVER_TOUCHED, work: NO_STORE, newId: () => 'x' });
}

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

const promptFs: PromptFileSystem = {
  async list(dir: string): Promise<readonly string[]> {
    const names = await readdir(dir);
    return names
      .filter((name) => name.endsWith('.md'))
      .sort()
      .map((name) => path.join(dir, name));
  },
  read: (file: string) => readFile(file, 'utf8'),
};

async function assembled(): Promise<string> {
  const always = { id: 'always', order: 1, render: () => '恒在', source: 'test://always' };
  const sections = [always, ...(await loadPromptSections(promptFs, WORKFLOW_PROMPTS_DIR))];
  return assemblePrompt(sections, {
    flags: { [WORKFLOW_PROMPT_FLAG]: true, [WORKFLOW_CATALOG_PROMPT_FLAG]: true },
    vars: workflowPromptVars(3),
  }).text;
}

describe('本包自带的提示词节领域无关、不夹带内部词', () => {
  it('有内容——一个空目录会让下面几条恒绿', async () => {
    expect((await markdownUnder(WORKFLOW_PROMPTS_DIR)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', async () => {
    const sections = await markdownUnder(WORKFLOW_PROMPTS_DIR);

    expect(sections.flatMap((one) => hitsOf(one.name, one.text, DOMAIN_WORDS))).toEqual([]);
  });

  it('不出现只有开发者才有上下文的内部词', async () => {
    const sections = await markdownUnder(WORKFLOW_PROMPTS_DIR);

    expect(sections.flatMap((one) => hitsOf(one.name, one.text, INTERNAL_JARGON))).toEqual([]);
  });

  it('不出现对模型辩解的反驳句式', async () => {
    const sections = await markdownUnder(WORKFLOW_PROMPTS_DIR);

    expect(sections.flatMap((one) => rebuttalsOf(one.name, one.text))).toEqual([]);
  });

  /**
   * **这一节点到的每一件 `workflow_xxx` 都得是工具面真有的。** 它与「发现入口」那条用例
   * 是同一条判据的全集形态：那条只守 `workflow_list`，这条守节里出现的每一个名字。
   */
  it('装出来的节里出现的每个 workflow_xxx 都在工具表里', async () => {
    const named = [...(await assembled()).matchAll(/workflow_[a-z_]+/g)].map((hit) => hit[0]);

    expect(named.length).toBeGreaterThan(0);
    expect(
      named.filter((name) => !(WORKFLOW_TOOL_NAMES as readonly string[]).includes(name)),
    ).toEqual([]);
  });
});

describe('三件工具的描述不夹带内部词，且把四个标记各说一遍', () => {
  it('描述与每一格的说明里，一个内部词、一个反驳句式都没有', () => {
    const offenders = tools().flatMap((tool) => {
      const text = `${tool.description}\n${modelTextOf(tool.inputSchema)}`;
      return [...hitsOf(tool.name, text, INTERNAL_JARGON), ...rebuttalsOf(tool.name, text)];
    });

    expect(tools().length).toBe(WORKFLOW_TOOL_NAMES.length);
    expect(offenders).toEqual([]);
  });

  /**
   * **四个标记的效力各不相同**（`[必经]` 真拦、`[需审批]` 先登记、`[并行]` 放开同层、
   * `[专家:x]` 交给专家执行），一句"会落成运行时强制的约束"把四个说成了一个。判据不落在
   * 措辞上，落在"每个标记都被单独点到了"。
   */
  it('workflow_start 的描述逐个点到每一个标记', () => {
    const start = tools().find((tool) => tool.name === 'workflow_start');
    const description = start?.description ?? '';

    const missing = WORKFLOW_MARKERS.filter((marker) => !description.includes(`[${marker}`));
    expect(missing).toEqual([]);
  });
});
