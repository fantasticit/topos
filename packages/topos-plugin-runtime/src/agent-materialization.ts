import type { ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import type { ToolExtensionContribution } from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import {
  guardedAgentExtension,
  guardedRunInterceptor,
  guardedToolExtension,
} from './generation-invocation-guards.js';

interface ManifestToolDescriptor {
  readonly id: string;
  readonly title?: string | undefined;
  readonly icon?: { readonly kind: 'symbol'; readonly name: string } | undefined;
  readonly presentation?:
    { readonly kind: 'descriptor'; readonly version: 1; readonly tone: string } | undefined;
}

interface OwnedToolExtension {
  readonly owner: string;
  readonly declarations: Map<string, ManifestToolDescriptor | undefined>;
  readonly records: OwnedPluginContribution[];
}

export interface MaterializedAgentContributions {
  readonly catalogActive: boolean;
  readonly toolExtensions: readonly ToolExtension[];
  readonly agentExtensions: readonly AgentExtension[];
  readonly runInterceptors: readonly RunInterceptor[];
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function manifestPresentationOf(manifest: ManifestToolDescriptor | undefined) {
  return manifest?.title === undefined ||
    manifest.icon === undefined ||
    manifest.presentation === undefined
    ? undefined
    : {
        title: manifest.title,
        icon: manifest.icon.name,
        tone: manifest.presentation.tone,
      };
}

function descriptorMatches(
  runtime: { readonly title: string; readonly icon: string; readonly tone: string },
  manifest: { readonly title: string; readonly icon: string; readonly tone: string },
): boolean {
  return (
    runtime.title === manifest.title &&
    runtime.icon === manifest.icon &&
    runtime.tone === manifest.tone
  );
}

function toolExtensionsOf(
  registry: PluginContributionRegistry,
  records: readonly OwnedPluginContribution[],
): readonly ToolExtension[] {
  const owned = new Map<ToolExtensionContribution['toolExtension'], OwnedToolExtension>();
  for (const record of records) {
    const extension = (objectOf(record.value) as ToolExtensionContribution | undefined)
      ?.toolExtension;
    if (record.kind !== 'tool' || typeof extension !== 'function') {
      continue;
    }
    const known = owned.get(extension);
    if (known !== undefined && known.owner !== record.plugin.id) {
      throw new Error('同一工具扩展不能由多个插件共同注册。');
    }
    const declaration = record.declaration as ManifestToolDescriptor | undefined;
    known?.declarations.set(record.id, declaration);
    known?.records.push(record);
    if (known === undefined) {
      owned.set(extension, {
        owner: record.plugin.id,
        declarations: new Map([[record.id, declaration]]),
        records: [record],
      });
    }
  }
  return [...owned].map(([extension, declaration]) => {
    const guarded = guardedToolExtension(registry, declaration.records, extension);
    return (context) =>
      guarded(context).map((tool) => {
        if (!declaration.declarations.has(tool.name)) {
          throw new Error(
            `插件 ${declaration.owner} 注册了未在 manifest 对账的工具 ${tool.name}。`,
          );
        }
        const presentation = manifestPresentationOf(declaration.declarations.get(tool.name));
        if (
          presentation !== undefined &&
          tool.uiPresentation !== undefined &&
          !descriptorMatches(tool.uiPresentation, presentation)
        ) {
          throw new Error(
            `PLUGIN_TOOL_DESCRIPTOR_MISMATCH：插件 ${declaration.owner} 的工具 ${tool.name} 运行时展示描述与 manifest 不一致。`,
          );
        }
        return Object.freeze({
          ...tool,
          owner: declaration.owner,
          ...(presentation === undefined ? {} : { uiPresentation: presentation }),
        });
      });
  });
}

function ownedCallbacks<T>(
  records: readonly OwnedPluginContribution[],
  field: 'agentExtension' | 'runInterceptor',
  valid: (value: unknown) => value is T,
): ReadonlyMap<T, readonly OwnedPluginContribution[]> {
  const owned = new Map<T, readonly OwnedPluginContribution[]>();
  for (const record of records) {
    const value = objectOf(record.value)?.[field];
    if (valid(value)) {
      owned.set(value, [...(owned.get(value) ?? []), record]);
    }
  }
  return owned;
}

export function materializeAgentContributions(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
  disabledContributionKeys?: ReadonlySet<string>,
): MaterializedAgentContributions {
  if (registry === undefined) {
    return Object.freeze({
      catalogActive: false,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  }
  const records = registry
    .list()
    .filter((record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id))
    .filter(
      (record) =>
        disabledContributionKeys === undefined ||
        !disabledContributionKeys.has(`${record.kind}:${record.id}`),
    );
  const agentExtensions = ownedCallbacks<AgentExtension>(
    records,
    'agentExtension',
    (value): value is AgentExtension => typeof value === 'function',
  );
  const runInterceptors = ownedCallbacks<RunInterceptor>(
    records,
    'runInterceptor',
    (value): value is RunInterceptor => typeof value === 'object' && value !== null,
  );
  return Object.freeze({
    // 空表仍代表组合根明确加载了“零插件”目录，不得误走静态 fallback。
    catalogActive: true,
    toolExtensions: toolExtensionsOf(registry, records),
    agentExtensions: [...agentExtensions].map(([extension, owned]) =>
      guardedAgentExtension(registry, owned, extension),
    ),
    runInterceptors: [...runInterceptors].map(([interceptor, owned]) =>
      guardedRunInterceptor(registry, owned, interceptor),
    ),
  });
}
