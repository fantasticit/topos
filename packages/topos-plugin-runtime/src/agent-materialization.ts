import type { Tool, ToolExtension, ToolUiPresentation } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import type {
  OwnerBoundModelToolExtensionContribution,
  PluginModelBindingAccess,
  ToolExtensionContribution,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import {
  guardedAgentExtension,
  guardedToolExtension,
  wrappedNarrowing,
} from './generation-invocation-guards.js';
import { materializePluginRunInterceptors } from './event-interceptor-generation.js';
import {
  assertOwnerBoundModelSlot,
  assertUniqueModelSlotOwners,
  isActivePluginContribution,
  ownerBoundModelToolContributionOf,
} from './model-binding-slots.js';

interface ManifestToolDescriptor {
  readonly id: string;
  readonly title?: string | undefined;
  readonly icon?: { readonly kind: 'symbol'; readonly name: string } | undefined;
  readonly presentation?:
    | {
        readonly kind: 'descriptor';
        readonly version: 1;
        readonly tone: string;
        readonly summary?: ToolUiPresentation['summary'];
      }
    | undefined;
}

interface OwnedToolExtension {
  readonly owner: string;
  readonly declarations: Map<string, ManifestToolDescriptor | undefined>;
  readonly records: OwnedPluginContribution[];
}

interface ToolDescriptorAuthority {
  readonly owner: string;
  readonly declarations: ReadonlyMap<string, ManifestToolDescriptor | undefined>;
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

function manifestPresentationOf(
  manifest: ManifestToolDescriptor | undefined,
): ToolUiPresentation | undefined {
  return manifest?.title === undefined ||
    manifest.icon === undefined ||
    manifest.presentation === undefined
    ? undefined
    : {
        title: manifest.title,
        icon: manifest.icon.name,
        tone: manifest.presentation.tone,
        ...(manifest.presentation.summary === undefined
          ? {}
          : { summary: manifest.presentation.summary }),
      };
}

/** 摘要规格逐字段比对：顺序即优先级，换序就是另一份规格。 */
function summaryMatches(
  runtime: ToolUiPresentation['summary'],
  manifest: ToolUiPresentation['summary'],
): boolean {
  if (runtime === undefined || manifest === undefined) {
    return runtime === manifest;
  }
  return (
    runtime.from === manifest.from &&
    runtime.fields.length === manifest.fields.length &&
    runtime.fields.every((field, index) => field === manifest.fields[index])
  );
}

function descriptorMatches(runtime: ToolUiPresentation, manifest: ToolUiPresentation): boolean {
  return (
    runtime.title === manifest.title &&
    runtime.icon === manifest.icon &&
    runtime.tone === manifest.tone &&
    summaryMatches(runtime.summary, manifest.summary)
  );
}

function materializedTool(tool: Tool, authority: ToolDescriptorAuthority): Tool {
  if (!authority.declarations.has(tool.name)) {
    throw new Error(`插件 ${authority.owner} 注册了未在 manifest 对账的工具 ${tool.name}。`);
  }
  const presentation = manifestPresentationOf(authority.declarations.get(tool.name));
  if (
    tool.uiPresentation !== undefined &&
    (presentation === undefined || !descriptorMatches(tool.uiPresentation, presentation))
  ) {
    throw new Error(
      `PLUGIN_TOOL_DESCRIPTOR_MISMATCH：插件 ${authority.owner} 的工具 ${tool.name} 运行时展示描述与 manifest 不一致。`,
    );
  }
  return Object.freeze({
    ...tool,
    ...wrappedNarrowing(tool, (narrowed) => materializedTool(narrowed, authority)),
    owner: authority.owner,
    ...(presentation === undefined ? {} : { uiPresentation: presentation }),
  });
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
    return (context) => guarded(context).map((tool) => materializedTool(tool, declaration));
  });
}

function ownerBoundToolExtensionsOf(
  registry: PluginContributionRegistry,
  records: readonly OwnedPluginContribution[],
  modelBindings: PluginModelBindingAccess | undefined,
): readonly ToolExtension[] {
  assertUniqueModelSlotOwners(registry);
  const owned = new Map<OwnerBoundModelToolExtensionContribution, OwnedToolExtension>();
  for (const record of records) {
    if (!isActivePluginContribution(registry, record)) {
      continue;
    }
    const contribution =
      record.kind === 'tool' ? ownerBoundModelToolContributionOf(record.value) : undefined;
    if (contribution === undefined) {
      continue;
    }
    assertOwnerBoundModelSlot(registry, record, contribution.slot);
    const known = owned.get(contribution);
    if (known !== undefined && known.owner !== record.plugin.id) {
      throw new Error('同一 owner-bound 工具扩展不能由多个插件共同注册。');
    }
    const declaration = record.declaration as ManifestToolDescriptor | undefined;
    known?.declarations.set(record.id, declaration);
    known?.records.push(record);
    if (known === undefined) {
      owned.set(contribution, {
        owner: record.plugin.id,
        declarations: new Map([[record.id, declaration]]),
        records: [record],
      });
    }
  }
  return [...owned].map(([contribution, authority]) => {
    const extension = contribution.create(modelBindings?.resolve(contribution.slot));
    const guarded = guardedToolExtension(registry, authority.records, extension);
    return (context) => guarded(context).map((tool) => materializedTool(tool, authority));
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

function toolAuthorityOf(
  records: readonly OwnedPluginContribution[],
): ToolDescriptorAuthority | undefined {
  const tools = records.filter((record) => record.kind === 'tool');
  const first = tools[0];
  if (first === undefined) {
    return undefined;
  }
  if (tools.some((record) => record.plugin.id !== first.plugin.id)) {
    throw new Error('同一 AgentExtension 的工具不能由多个插件共同注册。');
  }
  return {
    owner: first.plugin.id,
    declarations: new Map(
      tools.map((record) => [record.id, record.declaration as ManifestToolDescriptor | undefined]),
    ),
  };
}

function agentExtensionOwnerOf(records: readonly OwnedPluginContribution[]) {
  const first = records[0]?.plugin;
  if (first === undefined) {
    throw new Error('AgentExtension 缺少插件所有权记录。');
  }
  if (
    records.some(
      (record) =>
        record.plugin.id !== first.id ||
        record.plugin.version !== first.version ||
        record.plugin.generation !== first.generation,
    )
  ) {
    throw new Error('同一 AgentExtension 不能由多个插件 generation 共同注册。');
  }
  return first;
}

function materializedAgentExtension(
  registry: PluginContributionRegistry,
  records: readonly OwnedPluginContribution[],
  extension: AgentExtension,
): AgentExtension {
  const owner = agentExtensionOwnerOf(records);
  const guarded = guardedAgentExtension(registry, records, extension);
  const authority = toolAuthorityOf(records);
  return (context) => {
    const installation = guarded(context);
    if (installation?.tools === undefined || installation.tools.length === 0) {
      return installation;
    }
    if (authority === undefined) {
      throw new Error(`插件 ${owner.id} 的 AgentExtension 返回了工具，但没有 manifest 工具声明。`);
    }
    return Object.freeze({
      ...installation,
      tools: installation.tools.map((tool) => materializedTool(tool, authority)),
    });
  };
}

export function materializeAgentContributions(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
  disabledContributionKeys?: ReadonlySet<string>,
  modelBindings?: PluginModelBindingAccess,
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
  return Object.freeze({
    // 空表仍代表组合根明确加载了“零插件”目录，不得误走静态 fallback。
    catalogActive: true,
    toolExtensions: [
      ...toolExtensionsOf(registry, records),
      ...ownerBoundToolExtensionsOf(registry, records, modelBindings),
    ],
    agentExtensions: [...agentExtensions].map(([extension, owned]) =>
      materializedAgentExtension(registry, owned, extension),
    ),
    runInterceptors: materializePluginRunInterceptors(registry, records),
  });
}
