/**
 * **第五个面：知识库这个包自带的两样东西也得领域无关。**
 *
 * CLAUDE.md 那张表此前是「四个面、五份用例」，本文件把它变成第五个面。为什么必须
 * 新立一份而不是"进现有用例"：那四份**各自硬绑在本包的目录常量上**（core 的
 * `BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR`、`@topos/plugin-skill` 的
 * `BUILTIN_SKILLS_DIR`、`@topos/cli` 的 `srcRoot`），没有任何一份是跨包扫描的形态；
 * 而 vitest 按包跑、测试 import 走 `@/` 别名，跨包去读别人的目录常量本身违反包边界。
 * `@topos/plugin-skill` 那一份的文件头写着它从 core 那份逐条搬来，一个字没改——
 * 本仓每次给一个包加内置资产都是这么办的，这份也一样。
 *
 * ## 扫的是哪两块，以及为什么是这两块
 *
 *  1. **本包的提示词节**（`wikiPromptDir().dir` 整棵，含子目录）——它每一轮都进
 *     系统提示词，一个业务词进去就是把宿主的领域塞进了运行时。
 *  2. **缺省 `SCHEMA.md`**（`DEFAULT_SCHEMA`）——它比提示词更要紧：`wiki_init` 会把
 *     它**写进用户的工作区**，从此躺在那棵目录树里、被 git 记下来。它是**产出物**，
 *     因此除了领域无关，还要过 `@topos/experts` 那份 `FOREIGN_MARKS` 五条判据
 *     （别家产品名 / 别家环境变量 / 别家家目录 / 别家配置文件名 / 冒领作者）。
 *
 * `src/` 不在扫描范围里，与另外四个面一致：那四份扫的都是**资产**（提示词、专家、
 * 技能），源码那一条只有 `@topos/cli` 有，而它守的是"整棵源码树"那个完全不同的主张。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_SCHEMA } from '@/layout.js';
import { wikiPromptDir } from '@/prompts.js';

/**
 * **与 `@topos/core` 的 `test/composition/prompt-audits.test.ts` 逐字同源。**
 *
 * 取那一份而不是资产那两份的短表（9 个词），理由是本文件扫的第一块就是提示词节，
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

/**
 * 别家产品留下的痕迹，**与 `@topos/experts` 的 `test/builtin-packages.test.ts` 逐字同源**。
 *
 * 那个包是照抄进来的第三方资产，这五条是为它写的；缺省 `SCHEMA.md` 要过同一关，
 * 是因为它与那批资产有同一个性质——**会落进用户自己的目录并留在那里**。
 */
const FOREIGN_MARKS: readonly { readonly why: string; readonly pattern: RegExp }[] = [
  {
    why: 'codebuddy 这个名字（含 ${CODEBUDDY_*}、.codebuddy/、CODEBUDDY.md）',
    pattern: /codebuddy/i,
  },
  {
    why: '别家运行时才设置的变量，本仓给的是 SKILL_ROOT',
    pattern: /\b(?:CLAUDE|CURSOR|COPILOT|GEMINI)_[A-Z_]{2,}/,
  },
  { why: '别家的家目录，这台机器上不存在', pattern: /~\/\.(?:claude|codebuddy|cursor|gemini)\b/i },
  { why: '别家的项目级配置文件名，会留在用户自己的项目里', pattern: /\.cursorrules\b/ },
  {
    why: '把别家产品写死成产出的作者，会跟着产出物流出去',
    pattern:
      /author[\s\S]{0,80}?["'(:=]\s*["'](?:CodeBuddy|Claude|ChatGPT|Copilot|Gemini|Cursor|MiniMaxAI?)\b/i,
  },
];

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * 内部词与反驳句式，与 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md`
 * §1.5 的内部词闸同源。只扫提示词节：缺省 `SCHEMA.md` 的读者是用户，「模型按它组织」
 * 在那里是第三人称的事实陈述，不在此列。
 *
 * 事实源 + 本包追加的显式并集；事实源见 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。
 */
const INTERNAL_JARGON: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  // 本包追加
  '模型',
  '运行时',
  '这不是',
  '没有任何东西会',
  '没有任何一处',
];

/** 一棵目录下所有 `.md` 的相对路径与正文。 */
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

describe('本包自带的提示词节领域无关', () => {
  it('有内容——一个空目录会让下面那条恒绿', async () => {
    expect((await markdownUnder(wikiPromptDir().dir)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', async () => {
    const sections = await markdownUnder(wikiPromptDir().dir);

    expect(sections.flatMap((one) => domainHits(one.name, one.text))).toEqual([]);
  });

  it('不出现内部词与反驳句式——理由留在注释与 change 里，不写给模型', async () => {
    const sections = await markdownUnder(wikiPromptDir().dir);

    expect(
      sections.flatMap((one) =>
        INTERNAL_JARGON.filter((word) => one.text.includes(word)).map(
          (word) => `${one.name}: ${word}`,
        ),
      ),
    ).toEqual([]);
  });
});

/**
 * **缺省 `SCHEMA.md` 是产出物，判据因此比提示词节多一条。**
 *
 * 它由 `wiki_init` 写进用户的工作区，此后是那个人的文件——被 git 记下来、被同事读到、
 * 跟着仓库流出去。一个别家的产品名写在里面，删掉它的人不是我们。
 */
describe('缺省 SCHEMA.md 领域无关，且不带别家产品的痕迹', () => {
  it('不是空的——空字符串会让下面两条恒绿', () => {
    expect(DEFAULT_SCHEMA.trim().length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务的词汇', () => {
    expect(domainHits('SCHEMA.md', DEFAULT_SCHEMA)).toEqual([]);
  });

  /**
   * **它的读者是用户，不是模型。** 从前开头写着「这份文件是给你改的」——第二人称冲着模型
   * 说话，而这份文件由 `wiki_init` 写进用户的工作区、由人维护。面向用户的文字按
   * `control/rules/user-facing-copy.md` 一律用「您」；「你」一个都不许有，模型在这里只能是第三人称。
   */
  it('不用「你」称呼读者——这份文件由用户维护，模型在其中只是第三人称', () => {
    expect(DEFAULT_SCHEMA).not.toContain('你');
    expect(DEFAULT_SCHEMA).toContain('模型');
  });

  it('过 FOREIGN_MARKS 那五条：没有别家产品名、环境变量、家目录、配置文件名或冒领作者', () => {
    const offenders = FOREIGN_MARKS.filter((mark) => mark.pattern.test(DEFAULT_SCHEMA)).map(
      (mark) => mark.why,
    );

    expect(offenders).toEqual([]);
  });
});
