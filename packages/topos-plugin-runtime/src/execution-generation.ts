import type { AgentExtension } from '@topos/core/extension';
import type { SessionContext, ToolExtension } from '@topos/core';
import type {
  AuxiliaryModelBindingAccess,
  PluginModelBindingAccess,
  PluginRunAttachmentContext,
  PluginRunContext,
  PluginRunPreparationContext,
} from '@topos/plugin-node-api';

import {
  activatePluginRunContributions,
  materializePluginExternalInput,
  materializePluginRunContributions,
  planPluginRunPreparations,
  type ActivePluginRunContributions,
  type MaterializedPluginRunContributions,
  type PlannedPluginRunPreparations,
  type PluginRunPeersFor,
} from './agent-contributions.js';
import {
  materializeAgentContributions,
  type MaterializedAgentContributions,
} from './agent-materialization.js';
import type { OwnedPluginContribution } from './contribution-registry.js';
import type { PluginContributionGenerationSnapshot } from './contribution-generation-snapshot.js';

export type PluginExecutionGenerationErrorCode =
  | 'PLUGIN_TOOL_OWNER_CONFLICT'
  | 'PLUGIN_RUN_OWNER_CONFLICT'
  | 'PLUGIN_INPUT_TRANSFORM_OWNER_CONFLICT';

export class PluginExecutionGenerationError extends Error {
  constructor(
    readonly code: PluginExecutionGenerationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PluginExecutionGenerationError';
  }
}

export interface PluginExecutionGenerationOptions {
  readonly modelBindings?: PluginModelBindingAccess | undefined;
}

export interface MaterializedPluginExecutionGeneration {
  readonly toolExtensions: readonly ToolExtension[];
  readonly agentExtensions: readonly AgentExtension[];
  materializeRun(
    context: PluginRunContext,
    auxiliaryModels?: AuxiliaryModelBindingAccess,
  ): Promise<MaterializedPluginRunContributions>;
  activateRun(
    context: Omit<PluginRunAttachmentContext, 'peers'>,
    peersFor?: PluginRunPeersFor,
  ): Promise<ActivePluginRunContributions>;
  planRun(
    context: PluginRunPreparationContext,
    auxiliaryModels?: AuxiliaryModelBindingAccess,
  ): Promise<PlannedPluginRunPreparations>;
  transformInput(context: SessionContext, sourceText: string): Promise<string>;
}

function conflictCodeOf(
  kind: 'tool' | 'run' | 'input-transform',
): PluginExecutionGenerationErrorCode {
  if (kind === 'tool') {
    return 'PLUGIN_TOOL_OWNER_CONFLICT';
  }
  return kind === 'run' ? 'PLUGIN_RUN_OWNER_CONFLICT' : 'PLUGIN_INPUT_TRANSFORM_OWNER_CONFLICT';
}

function assertUniqueOwners(
  records: readonly OwnedPluginContribution[],
  kind: 'tool' | 'run' | 'input-transform',
): void {
  const owners = new Map<string, string>();
  for (const record of records) {
    if (record.kind !== kind) {
      continue;
    }
    const owner = owners.get(record.id);
    if (owner !== undefined && owner !== record.plugin.id) {
      throw new PluginExecutionGenerationError(
        conflictCodeOf(kind),
        `${kind} 贡献冲突 ${record.id}：${owner} 与 ${record.plugin.id}。`,
      );
    }
    owners.set(record.id, record.plugin.id);
  }
}

function emptyAgentContributions(): MaterializedAgentContributions {
  return Object.freeze({
    catalogActive: true,
    toolExtensions: Object.freeze([]),
    agentExtensions: Object.freeze([]),
    runInterceptors: Object.freeze([]),
  });
}

/**
 * 将工具工厂、运行贡献/附件与输入转换绑定到同一份 frozen generation。
 * 返回值没有“目录缺席”分支；空 snapshot 即各执行面的空闭集。
 */
export function materializePluginExecutionGeneration(
  snapshot: PluginContributionGenerationSnapshot,
  options: PluginExecutionGenerationOptions = {},
): MaterializedPluginExecutionGeneration {
  const registry = snapshot.registry;
  const records = registry?.list() ?? [];
  assertUniqueOwners(records, 'tool');
  assertUniqueOwners(records, 'run');
  assertUniqueOwners(records, 'input-transform');
  const agent =
    registry === undefined
      ? emptyAgentContributions()
      : materializeAgentContributions(registry, undefined, undefined, options.modelBindings);
  return Object.freeze({
    toolExtensions: Object.freeze([...agent.toolExtensions]),
    agentExtensions: Object.freeze([...agent.agentExtensions]),
    materializeRun(context: PluginRunContext, auxiliaryModels?: AuxiliaryModelBindingAccess) {
      return materializePluginRunContributions(registry, context, undefined, auxiliaryModels);
    },
    activateRun(context: Omit<PluginRunAttachmentContext, 'peers'>, peersFor?: PluginRunPeersFor) {
      return activatePluginRunContributions(registry, context, undefined, peersFor);
    },
    planRun(context: PluginRunPreparationContext, auxiliaryModels?: AuxiliaryModelBindingAccess) {
      return planPluginRunPreparations(registry, context, undefined, auxiliaryModels);
    },
    transformInput(context: SessionContext, sourceText: string) {
      return materializePluginExternalInput(registry, context, sourceText);
    },
  });
}
