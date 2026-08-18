import { readFile, readdir } from 'node:fs/promises';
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

const MAIN_FILES = [
  '00-identity.md',
  '10-loop.md',
  '20-tools.md',
  '22-errors.md',
  '24-work.md',
  '25-memory.md',
  '26-approval.md',
  '28-skills.md',
  '29-workspace.md',
  '30-workflow.md',
  '32-artifacts.md',
  '34-subagent.md',
  '35-team.md',
  '36-context.md',
  '40-safety.md',
  '90-language.md',
];

async function builtinFiles(): Promise<string[]> {
  const names = await readdir(BUILTIN_PROMPTS_DIR);
  return names.filter((name) => name.endsWith('.md')).sort();
}

const CLOSED_OFF = promptFlagsOf({ tools: [], artifactTools: false });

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

    expect(declared).toEqual([0, 10, 20, 22, 24, 25, 26, 28, 29, 30, 32, 34, 35, 36, 40, 90]);
  });

  it('安全约束节的 order 与全局约定一致，插件永远插不到它之前', async () => {
    const contents = await readFile(path.join(BUILTIN_PROMPTS_DIR, '40-safety.md'), 'utf8');

    expect(parsePromptSection('40-safety.md', contents).order).toBe(SAFETY_SECTION_ORDER);
  });

  it('恒启用节只需工作区根这一个必然存在的变量；能力节靠全集 flags 跳过', async () => {
    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);

    const assembled = assemblePrompt(sections, {
      flags: CLOSED_OFF,
      vars: { workspaceRoot: '/tmp/ws' },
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

  it('prompts/ 在发布物里：不进 files 就等于装了包却没有基础节', async () => {
    const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8')) as {
      files: string[];
    };

    expect(manifest.files).toContain('prompts');
  });
});
