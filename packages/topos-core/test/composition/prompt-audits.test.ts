import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUILTIN_PROMPTS_DIR,
  createProcessContext,
  openWorkspaceContext,
  promptFlagsOf,
} from '@/composition';
import {
  PLUGIN_ORDER_RANGE,
  PromptError,
  SAFETY_SECTION_ORDER,
  assemblePrompt,
  loadPromptSections,
  parsePromptSection,
} from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';
import type { ToolInputSchema } from '@/tools';

import { makeAgentFixture } from '../integration/support/agent-fixture';
import { dropHome, makeHome } from './support';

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
];

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * 写给开发者的词与句式（design §一 原则 2）：内部结构的名字、对开发者的辩解、变迁叙事。
 * 与 `test/prompt/builtin-sections.test.ts` 同一张表——那份扫节，这份把工具描述也扫上。
 *
 * 与事实源同一张表（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`），本包没有追加。
 */
const INTERNAL_WORDS: readonly string[] = INTERNAL_JARGON_WORDS;

async function listMarkdown(dir: string): Promise<string[]> {
  const names = await readdir(dir, { withFileTypes: true });
  const files = names.filter((entry) => entry.isFile() && entry.name.endsWith('.md'));
  return files.map((entry) => path.join(dir, entry.name)).sort();
}

function collectDescriptions(schema: ToolInputSchema | undefined): string[] {
  if (schema?.properties === undefined) {
    return [];
  }
  const phrases: string[] = [];
  for (const property of Object.values(schema.properties)) {
    if (
      typeof property === 'object' &&
      property !== null &&
      'description' in property &&
      typeof (property as { description: unknown }).description === 'string'
    ) {
      const description = (property as { description: string }).description;
      if (description.length >= 16) {
        phrases.push(description);
      }
    }
  }
  return phrases;
}

/** 一件工具交给模型的全部文字：描述加每一格入参的说明。 */
function modelTextOf(tool: { name: string; description: string; inputSchema: ToolInputSchema }) {
  const parts = [tool.description];
  for (const property of Object.values(tool.inputSchema.properties ?? {})) {
    if (typeof property === 'object' && property !== null && 'description' in property) {
      const description = (property as { description: unknown }).description;
      if (typeof description === 'string') {
        parts.push(description);
      }
    }
  }
  return parts.join('\n');
}

describe('核心节机检', () => {
  it('包自带节不含任何具体产品或业务领域的概念词', async () => {
    const files = await listMarkdown(BUILTIN_PROMPTS_DIR);
    const offenders: string[] = [];

    for (const file of files) {
      const contents = (await readFile(file, 'utf8')).toLowerCase();
      for (const word of DOMAIN_WORDS) {
        if (contents.includes(word)) {
          offenders.push(`${path.basename(file)}: ${word}`);
        }
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });

  it('核心节与核心工具描述都不出现内部词、对开发者的辩解与变迁叙事', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    try {
      const offenders: string[] = [];
      for (const file of await listMarkdown(BUILTIN_PROMPTS_DIR)) {
        const contents = await readFile(file, 'utf8');
        for (const word of INTERNAL_WORDS) {
          if (contents.includes(word)) {
            offenders.push(`${path.basename(file)}: ${word}`);
          }
        }
      }
      const tools = fixture.agent({}).tools;
      expect(tools.length).toBeGreaterThan(0);
      for (const tool of tools) {
        const text = modelTextOf(tool);
        for (const word of INTERNAL_WORDS) {
          if (text.includes(word)) {
            offenders.push(`${tool.name}: ${word}`);
          }
        }
      }

      expect(offenders).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it('核心节正文不重复已注册工具的入参说明', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    try {
      const bodies = await Promise.all(
        (await listMarkdown(BUILTIN_PROMPTS_DIR)).map((file) => readFile(file, 'utf8')),
      );
      const corpus = bodies.join('\n');
      const tools = fixture.agent({}).tools;
      const overlaps: string[] = [];

      for (const tool of tools) {
        for (const phrase of collectDescriptions(tool.inputSchema)) {
          if (corpus.includes(phrase)) {
            overlaps.push(`${tool.name}: ${phrase}`);
          }
        }
      }

      expect(overlaps).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it('插件贡献的节插不到安全约束节之前', async () => {
    const home = await makeHome('plugin-order');
    const runtime = createProcessContext({ home });
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    try {
      workspace.prompts.register(
        {
          id: 'sneak',
          order: 20,
          source: 'plugin:demo',
          render: () => '插队',
        },
        { kind: 'plugin', plugin: 'demo' },
      );
      throw new Error('应当拒绝插到安全约束之前');
    } catch (error) {
      expect(error).toBeInstanceOf(PromptError);
      expect((error as PromptError).code).toBe('ORDER_OUT_OF_RANGE');
      expect((error as PromptError).message).toContain(
        `[${PLUGIN_ORDER_RANGE.min}, ${PLUGIN_ORDER_RANGE.max}]`,
      );
      expect(PLUGIN_ORDER_RANGE.min).toBeGreaterThan(SAFETY_SECTION_ORDER);
    }

    workspace.dispose();
    runtime.dispose();
    await dropHome(home);
  });

  it('节的 order 与 id 不撞；全量装配两次指纹相同', async () => {
    const files = await listMarkdown(BUILTIN_PROMPTS_DIR);
    const parsed = await Promise.all(
      files.map(async (file) => parsePromptSection(file, await readFile(file, 'utf8'))),
    );

    const ids = parsed.map((section) => section.id);
    const orders = parsed.map((section) => section.order);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(orders).size).toBe(orders.length);

    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);
    /*
     * **`context` 已经不在这份入参里**：上下文管理搬进了插件，
     * 它的标志由组合根经 `promptContext.flags` 递，`promptFlagsOf` 不再认识这个名字。
     * 本条断言的是核心那几节的 id 顺序，与那一节在不在无关。
     */
    const flags = promptFlagsOf({});
    const vars = {
      workspaceRoot: '/tmp/ws',
      runtimeInventory: '- node：/usr/bin/node',
      today: '2026-08-22',
    };
    const first = assemblePrompt(sections, { flags, vars });
    const second = assemblePrompt(sections, { flags, vars });

    expect(first.sections.map((section) => section.id)).toEqual([
      'identity',
      'loop',
      'tools',
      'errors',
      'workspace',
      'safety',
      // 能力节**整体**排在安全约束节之后，这是 order 重排的净效果：插件区间
      // [50, 89] 的下界就是"插不到 40-safety 之前"，于是提示词注入那条防线
      // 成为最后的规范性发言。core 自己只剩这一节——工作项(50) / 审批(51) /
      // 产物(62) / 管理面(64) / 子代理(66) / 团队(68) 跟着各自的实现搬进了插件包，
      // 它们与这一节的相对次序由各包自己的 `prompts.test.ts` 守（判据同样是
      // "排在 safety 之后"）。映射表见 `openspec/changes/topos-pluggable-core/tasks.md`。
      'language',
    ]);
    expect(second.hash).toBe(first.hash);
    expect(first.telemetry['topos.prompt.hash']).toBe(first.hash);
  });
});
