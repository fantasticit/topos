/**
 * 工作项四件工具的摘要规格（G2 U4 的声明式规格，硬切 C4）。
 *
 * 平台从前在 App 的摘要表里替本包写着四条摘要：建项取标题或「N 项」、改项与豁免回查工作项
 * 标题、查询翻状态词。迁回 owner 之后只有建项那一条是声明式规格表达得了的（取入参顶层的
 * `title`）；另外三条要查表或翻译，超出声明式能力（design §23.8 / §23.9「实现差异」），
 * 不出摘要——工具卡标题「任务列表」照常显示，状态的变化由清单卡说。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createWorkTools } from '@/tools';
import type { WorkStore } from '@/types';

interface DeclaredTool {
  readonly id: string;
  readonly presentation?: {
    readonly summary?: { readonly from: string; readonly fields: readonly string[] };
  };
}

const manifest = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8'),
) as { readonly toposPlugin: { readonly declares: { readonly tools: readonly DeclaredTool[] } } };

const declared = manifest.toposPlugin.declares.tools;

const NEVER: WorkStore = {
  load: async () => [],
  apply: async () => ({ ok: true, items: [], changed: [] }),
};

describe('工作项工具摘要规格', () => {
  it('只有建项声明摘要（取标题），其余三件不声明', () => {
    expect(declared.map((tool) => [tool.id, tool.presentation?.summary])).toEqual([
      ['work_create', { from: 'input', fields: ['title'] }],
      ['work_update', undefined],
      ['work_query', undefined],
      ['work_waive', undefined],
    ]);
  });

  it('规格里的每个字段都是该工具入参声明过的顶层键', () => {
    const tools = createWorkTools({ store: NEVER, assignees: [] });
    for (const tool of declared) {
      const properties = Object.keys(
        tools.find((candidate) => candidate.name === tool.id)?.inputSchema.properties ?? {},
      );
      for (const field of tool.presentation?.summary?.fields ?? []) {
        expect(properties).toContain(field);
      }
    }
  });
});
