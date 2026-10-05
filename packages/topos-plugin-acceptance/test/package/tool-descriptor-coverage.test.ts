import { describe, expect, it } from 'vitest';

import type { PluginToolDeclaration } from '@topos/plugin-contract';

import { workspacePluginManifests } from '../fixtures/workspace-plugin-manifests.js';

const ALLOWED_MISSING_TOOL_DESCRIPTORS = {
  '@topos/plugin-artifact': [
    'artifact_draft',
    'artifact_publish',
    'artifact_read',
    'artifact_search',
  ],
  '@topos/plugin-context': ['blob_read'],
  '@topos/plugin-desktop-pet': ['desktop_pet_install'],
  '@topos/plugin-external-agent': [
    'external_agent_cancel',
    'external_agent_dispatch',
    'external_agent_inspect',
    'external_agent_list',
    'external_agent_send',
    'external_agent_wait',
  ],
  '@topos/plugin-memory': ['memory_remove', 'memory_search', 'memory_update', 'memory_write'],
  '@topos/plugin-subagent': ['subagent_experts', 'subagent_start', 'subagent_wait'],
  '@topos/plugin-team': [
    'blackboard_read',
    'blackboard_write',
    'expert_create',
    'team_create',
    'team_start',
  ],
  '@topos/plugin-work': ['work_create', 'work_query', 'work_update', 'work_waive'],
} as const;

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
    expect(Object.keys(ALLOWED_MISSING_TOOL_DESCRIPTORS)).toHaveLength(8);
    expect(Object.values(ALLOWED_MISSING_TOOL_DESCRIPTORS).flat()).toHaveLength(28);
  });
});
