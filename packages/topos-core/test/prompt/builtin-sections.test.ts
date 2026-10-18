import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, promptFlagsOf } from '@/composition';
import { assemblePrompt, parsePromptSection, SAFETY_SECTION_ORDER } from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';
import { loadPromptSections } from '@/prompt';

/**
 * design §9 末段：**包应自带一套领域无关的基础节**。
 * 宿主业务词汇。命中任何一个都说明基础节已经不再领域无关。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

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
];

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * **模型可见文本只写现状与动作**（`topos-prompt-hygiene-and-web-access` design §一 原则 2）。
 * 下面这些是写给开发者的词与句式：内部结构的名字（装配、宿主、接缝、本项目、本进程）、
 * 对开发者的辩解（「这不是遗漏」「这不是限制」「没有任何机制」）、以及变迁叙事
 * （从前、以前、至今仍）。它们出现在节里，说明注释里的论证又被原样写给了模型。
 *
 * 与事实源同一张表（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`），本包没有追加。
 */
const INTERNAL_WORDS: readonly string[] = INTERNAL_JARGON_WORDS;

/**
 * core 自己 `prompts/` 下那几份。
 *
 * **order 在 [50, 89] 的各能力节已经不在
 * 这里了**：它们跟着各自的实现搬给了对应能力 owner，由 owner 包的提示词行为用例
 * 用同一套判据守着。留在这张表里的是
 * **恒启用的那几节**加一份插件能力节——那正是 core 收缩之后该有的样子。
 */
const MAIN_FILES = [
  '00-identity.md',
  '10-loop.md',
  '20-tools.md',
  '22-errors.md',
  '29-workspace.md',
  '40-safety.md',
  /*
   * **`41-mode.md` 是 core 收缩到底之后长回来的第一节能力节**，而它长在 core 是对的：
   * 沙箱模式不是任何能力块的概念，是**运行本身的属性**。它带 `when: readOnly`，
   * 因此下面「全集 flags 关掉之后只剩恒启用那几节」的用例里它照旧不出现。
   */
  '41-mode.md',
  /*
   * **`45-deferred-capabilities.md` 是第二节运行属性节**：本次运行有没有按需加载的能力
   * （`when: deferredCapabilities`）。与 `41-mode.md` 同理不属于任何能力块，因此
   * 「全集 flags 关掉之后只剩恒启用那几节」的用例里它同样不出现。
   */
  '45-deferred-capabilities.md',
  '90-language.md',
];

async function builtinFiles(): Promise<string[]> {
  const names = await readdir(BUILTIN_PROMPTS_DIR);
  return names.filter((name) => name.endsWith('.md')).sort();
}

const CLOSED_OFF = promptFlagsOf({ tools: [] });

describe('包自带的基础提示词节', () => {
  it('主目录是恒启用节加各能力节，optional 不在这份清单里', async () => {
    expect(await builtinFiles()).toEqual(MAIN_FILES);
  });

  it('每一节都在 frontmatter 里显式声明 order，文件名前缀不参与定序', async () => {
    const files = await builtinFiles();
    const declared = await Promise.all(
      files.map(async (name) => {
        const contents = await readFile(path.join(BUILTIN_PROMPTS_DIR, name), 'utf8');
        return parsePromptSection(name, contents).order;
      }),
    );

    /*
     * **要外置的能力节刻意不再与文件名前缀同调**（`topos-pluggable-core`
     * tasks.md 的 order 映射表）：它们要变成插件贡献的节，而插件区间是 [50, 89]。
     * 各节的 order 都已改到插件区间。文件名留在原前缀是有意的——搬家之前重命名
     * 只会把 diff 淹掉。
     *
     * 留在 core 的节（identity / loop / tools / errors / approval / workspace /
     * safety / language）一个数字都不动，因此 `26` 与 `29` 仍在安全约束节之前。
     *
     * 这一条因此从"顺带确认前缀与 order 一致"变成了本用例名字真正说的那件事：
     * **前缀不参与定序**，order 只认 frontmatter。
     */
    expect(declared).toEqual([0, 10, 20, 22, 29, 40, 41, 45, 90]);
  });

  it('安全约束节的 order 与全局约定一致，插件永远插不到它之前', async () => {
    const contents = await readFile(path.join(BUILTIN_PROMPTS_DIR, '40-safety.md'), 'utf8');

    expect(parsePromptSection('40-safety.md', contents).order).toBe(SAFETY_SECTION_ORDER);
  });

  it('恒启用节只需工作区根这一个必然存在的变量；能力节靠全集 flags 跳过', async () => {
    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);

    const assembled = assemblePrompt(sections, {
      flags: CLOSED_OFF,
      vars: {
        workspaceRoot: '/tmp/ws',
        runtimeInventory: '- node：/usr/bin/node',
        today: '2026-08-22',
      },
    });

    expect(assembled.sections.map((section) => section.id)).toEqual([
      'identity',
      'loop',
      'tools',
      'errors',
      'workspace',
      'safety',
      'language',
    ]);
    expect(assembled.text.length).toBeGreaterThan(200);
    expect(assembled.text).not.toMatch(/性格|口吻|你是一个/);
  });

  it('正文领域无关：不出现任何宿主业务、格式或产品的词汇', async () => {
    const files = await builtinFiles();
    const offenders: string[] = [];

    for (const name of files) {
      const contents = (await readFile(path.join(BUILTIN_PROMPTS_DIR, name), 'utf8')).toLowerCase();
      for (const word of DOMAIN_WORDS) {
        if (contents.includes(word)) {
          offenders.push(`${name}: ${word}`);
        }
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });

  it('正文只写现状与动作：不出现内部词、对开发者的辩解与变迁叙事', async () => {
    const files = await builtinFiles();
    const offenders: string[] = [];

    for (const name of files) {
      const contents = await readFile(path.join(BUILTIN_PROMPTS_DIR, name), 'utf8');
      for (const word of INTERNAL_WORDS) {
        if (contents.includes(word)) {
          offenders.push(`${name}: ${word}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('prompts/ 在发布物里：不进 files 就等于装了包却没有基础节', async () => {
    const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8')) as {
      files: string[];
    };

    expect(manifest.files).toContain('prompts');
  });
});
