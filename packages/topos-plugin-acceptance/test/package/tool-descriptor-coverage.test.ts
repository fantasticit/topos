import { describe, expect, it } from 'vitest';

import type { PluginToolDeclaration } from '@topos/plugin-contract';

import { workspacePluginManifests } from '../fixtures/workspace-plugin-manifests.js';

const ALLOWED_MISSING_TOOL_DESCRIPTORS = {} as const;

function hasCompleteDescriptor(tool: PluginToolDeclaration): boolean {
  return tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined;
}

function missingDescriptorsByOwner(): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(
    workspacePluginManifests()
      .map(
        ({ manifest }) =>
          [
            manifest.id,
            manifest.declares.tools
              .filter((tool) => !hasCompleteDescriptor(tool))
              .map((tool) => tool.id)
              .sort(),
          ] as const,
      )
      .filter(([, tools]) => tools.length > 0)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

describe('插件工具展示描述迁移棘轮', () => {
  it('精确记录仍需迁回 owner manifest 的工具，不允许新增或偷换欠账', () => {
    expect(missingDescriptorsByOwner()).toEqual(ALLOWED_MISSING_TOOL_DESCRIPTORS);
    expect(
      workspacePluginManifests().reduce(
        (count, { manifest }) => count + manifest.declares.tools.length,
        0,
      ),
      // 合并历史检索工具与已撤销能力的移除，完整描述欠账保持为零；
      // 2026-12-02 旧外部执行插件整包删除，随之少 6 个主模型工具；
      // 2026-12-03 新增一件带完整展示描述的工具。
    ).toBe(50);
    expect(Object.keys(ALLOWED_MISSING_TOOL_DESCRIPTORS)).toHaveLength(0);
    expect(Object.values(ALLOWED_MISSING_TOOL_DESCRIPTORS).flat()).toHaveLength(0);
  });
});
