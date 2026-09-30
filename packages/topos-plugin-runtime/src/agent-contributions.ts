import type { ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import type {
  AgentExtensionContribution,
  RunInterceptorContribution,
  ToolExtensionContribution,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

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

function unique<T>(values: readonly T[]): readonly T[] {
  return Object.freeze([...new Set(values)]);
}

export function materializeAgentContributions(
  registry: PluginContributionRegistry | undefined,
): MaterializedAgentContributions {
  if (registry === undefined) {
    return Object.freeze({
      catalogActive: false,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  }
  const records = registry.list();
  const values = records.map((record) => objectOf(record.value));
  return Object.freeze({
    catalogActive: records.length > 0,
    toolExtensions: unique(
      values.flatMap((value) => {
        const extension = value?.toolExtension as ToolExtensionContribution['toolExtension'];
        return typeof extension === 'function' ? [extension] : [];
      }),
    ),
    agentExtensions: unique(
      values.flatMap((value) => {
        const extension = value?.agentExtension as AgentExtensionContribution['agentExtension'];
        return typeof extension === 'function' ? [extension] : [];
      }),
    ),
    runInterceptors: unique(
      values.flatMap((value) => {
        const interceptor = value?.runInterceptor as
          RunInterceptorContribution['runInterceptor'] | undefined;
        return interceptor === undefined ? [] : [interceptor];
      }),
    ),
  });
}
