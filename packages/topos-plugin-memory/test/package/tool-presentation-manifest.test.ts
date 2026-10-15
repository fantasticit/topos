/**
 * 四件记忆工具的摘要规格由本包 manifest 声明（硬切 C2-5 / G2 U4）。
 *
 * 平台从前在 App 的摘要表里替本包写着四条规则；搬回 owner 之后规格只此一处，且字段必须
 * 真的是工具入参里的顶层键——写一个入参里不存在的键，摘要就安静地永远缺席。
 *
 * 旧表里写入取 `title ?? key`、检索取 `query`，而这三个键从来不在入参 schema 里（写入与
 * 检索的入参只有 `text` 等），也就是说合法入参下那两条一次都没出过摘要。照搬会违反上面
 * 那条判据，改成 `text` 又会让界面多出一行从未有过的摘要（可见变化须先过 UX），所以这两件
 * 工具不声明规格，界面与现状逐字相同。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createMemoryRepositoryTools } from '@/repository-tools';
import type { MemoryRepository } from '@/types';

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

describe('记忆工具摘要规格', () => {
  it('更新与删除取记忆标识；写入与检索不声明摘要', () => {
    expect(declared.map((tool) => [tool.id, tool.presentation?.summary])).toEqual([
      ['memory_write', undefined],
      ['memory_search', undefined],
      ['memory_update', { from: 'input', fields: ['id'] }],
      ['memory_remove', { from: 'input', fields: ['id'] }],
    ]);
  });

  it('规格里的每个字段都是该工具入参声明过的顶层键', () => {
    const tools = createMemoryRepositoryTools({ repository: {} as MemoryRepository });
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
