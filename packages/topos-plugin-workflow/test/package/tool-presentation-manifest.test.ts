/**
 * 三件工具的摘要规格由本包 manifest 声明（硬切 C7 / G2 U4）。
 *
 * 平台从前在 App 的摘要表里替本包写着「装载 / 启动流程摘要取 name」；搬回 owner 之后，
 * 规格只此一处，且字段必须真的是工具入参里的顶层键——写一个入参里不存在的键，摘要就
 * 安静地永远缺席。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { WorkId } from '@topos/plugin-work';

import { createWorkflowTools } from '@/tools';

import { memoryEventStore, memoryWorkStore } from '../support';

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

describe('Workflow 工具摘要规格', () => {
  it('装载与启动取流程名，清单工具没有入参因而不声明摘要', () => {
    expect(declared.map((tool) => [tool.id, tool.presentation?.summary])).toEqual([
      ['workflow_load', { from: 'input', fields: ['name'] }],
      ['workflow_start', { from: 'input', fields: ['name'] }],
      ['workflow_list', undefined],
    ]);
  });

  it('规格里的每个字段都是该工具入参声明过的顶层键', () => {
    const tools = createWorkflowTools({
      newId: () => 'wf-1' as WorkId,
      source: { list: async () => [], load: async () => null },
      work: memoryWorkStore(memoryEventStore()),
    });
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
