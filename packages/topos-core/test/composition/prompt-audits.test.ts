import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUILTIN_OPTIONAL_PROMPTS_DIR,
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

describe('核心节机检', () => {
  it('包自带节不含任何具体产品或业务领域的概念词', async () => {
    const files = [
      ...(await listMarkdown(BUILTIN_PROMPTS_DIR)),
      ...(await listMarkdown(BUILTIN_OPTIONAL_PROMPTS_DIR)),
    ];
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

  it('核心节正文不重复已注册工具的入参说明', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    try {
      const bodies = await Promise.all(
        (await listMarkdown(BUILTIN_PROMPTS_DIR)).map((file) => readFile(file, 'utf8')),
      );
      const corpus = bodies.join('\n');
      const tools = fixture.agent({ work: {}, artifactTools: true }).tools;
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
    const flags = promptFlagsOf({
      work: {},
      permission: {},
      workflow: {},
      subagent: {},
      context: { mode: 'auto' },
    });
    const vars = { workspaceRoot: '/tmp/ws', skillCatalog: '- 某技能', expertCatalog: '- 某专家' };
    const first = assemblePrompt(sections, { flags, vars });
    const second = assemblePrompt(sections, { flags, vars });

    expect(first.sections.map((section) => section.id)).toEqual([
      'identity',
      'loop',
      'tools',
      'errors',
      'work',
      'approval',
      'skills',
      'workspace',
      'workflow',
      'artifacts',
      'subagent',
      'context',
      'safety',
      'language',
    ]);
    expect(second.hash).toBe(first.hash);
    expect(first.telemetry['topos.prompt.hash']).toBe(first.hash);
  });
});
