/**
 * 延迟加载用例的共用夹具：一个中性的「示例插件甲」，带两件工具、一节提示词、一组延迟声明。
 *
 * 工具 schema 刻意带约束（枚举、必填），用来证明展开后进入工具表的是**原样**的定义，
 * 而不是被压成 `arguments: object` 的网关形态。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { DeferredToolGroup } from '@/composition/deferred-tools';
import type { PromptDirectory } from '@/prompt/watch';
import type { SessionEvent } from '@/session/types';
import type { ToolInputSchema } from '@/tools/types';

import { fakeTool, type FakeTool } from '../loop/support';

export const PLUGIN_A = 'example-plugin-a';
export const PLUGIN_B = 'example-plugin-b';

export const SECTION_BODY = '示例插件甲的使用说明：先列出条目，再逐条处理。';

export const SCHEMA_A: ToolInputSchema = {
  type: 'object',
  properties: {
    mode: { type: 'string', enum: ['first', 'second'] },
    count: { type: 'integer', minimum: 1 },
  },
  required: ['mode'],
};

export const GROUP_A: DeferredToolGroup = Object.freeze({
  key: 'example-a',
  title: '示例能力甲',
  summary: '示例能力甲的一句话说明。',
  owner: PLUGIN_A,
  toolNames: Object.freeze(['example_tool_a', 'example_tool_b']),
  sectionIds: Object.freeze(['example-section']),
});

export const GROUP_B: DeferredToolGroup = Object.freeze({
  key: 'example-b',
  title: '示例能力乙',
  summary: '示例能力乙的一句话说明。',
  owner: PLUGIN_B,
  toolNames: Object.freeze(['example_tool_c']),
  sectionIds: Object.freeze([]),
});

export interface OwnedTool extends FakeTool {
  readonly owner: string;
}

export function ownedTool(name: string, owner: string, schema?: ToolInputSchema): OwnedTool {
  const base = fakeTool({ name });
  return Object.assign(base, { owner, ...(schema === undefined ? {} : { inputSchema: schema }) });
}

export function pluginTools(): {
  readonly a: OwnedTool;
  readonly b: OwnedTool;
  readonly c: OwnedTool;
} {
  return {
    a: ownedTool('example_tool_a', PLUGIN_A, SCHEMA_A),
    b: ownedTool('example_tool_b', PLUGIN_A),
    c: ownedTool('example_tool_c', PLUGIN_B),
  };
}

export interface SectionScratch {
  readonly dirs: readonly PromptDirectory[];
  cleanup(): Promise<void>;
}

/** 在临时目录里铺一份插件节；`when` 给了就写进 frontmatter。 */
export async function pluginSectionDir(
  options: { readonly when?: string; readonly id?: string } = {},
): Promise<SectionScratch> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'topos-deferred-'));
  const dir = path.join(scratch, 'plugin-prompts');
  await mkdir(dir, { recursive: true });
  const frontmatter = [
    `id: ${options.id ?? 'example-section'}`,
    'order: 60',
    ...(options.when === undefined ? [] : [`when: ${options.when}`]),
  ];
  await writeFile(
    path.join(dir, '60-example-section.md'),
    `---\n${frontmatter.join('\n')}\n---\n\n${SECTION_BODY}\n`,
  );
  return {
    dirs: [{ dir, origin: { kind: 'plugin', plugin: PLUGIN_A } }],
    cleanup: () => rm(scratch, { recursive: true, force: true }),
  };
}

export function systemPromptText(events: readonly SessionEvent[]): string {
  const prompt = events.find((event) => event.type === 'system.prompt');
  if (prompt?.type !== 'system.prompt') {
    throw new Error('应当记下系统提示词');
  }
  return prompt.text;
}

export function runToolsEvents(
  events: readonly SessionEvent[],
): readonly Extract<SessionEvent, { type: 'run.tools' }>[] {
  return events.filter(
    (event): event is Extract<SessionEvent, { type: 'run.tools' }> => event.type === 'run.tools',
  );
}

export function toolNamesOf(event: { readonly tools: readonly { name: string }[] }): string[] {
  return event.tools.map((tool) => tool.name);
}
