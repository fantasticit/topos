import { createDisposer, type Tool, type ToolExtension } from '@topos/core';
import type { AgentExtension, AgentInstallation, RunInterceptor } from '@topos/core/extension';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import { assertPluginContributionGenerationActive } from './contribution-generation-snapshot.js';

function assertRecordsActive(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
): void {
  for (const record of records) {
    assertPluginContributionGenerationActive(registry, record.plugin, record);
  }
}

export async function invokeGuardedPluginContribution<T>(
  registry: PluginContributionRegistry | undefined,
  record: OwnedPluginContribution,
  invoke: () => T | Promise<T>,
): Promise<T> {
  const assertCurrent = () => assertRecordsActive(registry, [record]);
  assertCurrent();
  try {
    const value = await invoke();
    assertCurrent();
    return value;
  } catch (error) {
    assertCurrent();
    throw error;
  }
}

/**
 * 包一层工具时把收窄口子也包上：展开原件只会拷走原件的 `narrowTo`，收窄出来的那件
 * 就绕过了外面这层（世代守卫、所有者盖章）。原件不会收窄时什么都不加。
 */
export function wrappedNarrowing(
  tool: Tool,
  wrap: (narrowed: Tool) => Tool,
): Pick<Tool, 'narrowTo'> {
  const narrowTo = tool.narrowTo?.bind(tool);
  return narrowTo === undefined ? {} : { narrowTo: (aliases) => wrap(narrowTo(aliases)) };
}

function guardedTool(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  tool: Tool,
): Tool {
  return Object.freeze({
    ...tool,
    ...wrappedNarrowing(tool, (narrowed) => guardedTool(registry, records, narrowed)),
    async execute(...args: Parameters<Tool['execute']>) {
      assertRecordsActive(registry, records);
      return tool.execute(...args);
    },
  });
}

export function guardedToolExtension(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  extension: ToolExtension,
): ToolExtension {
  return (context) => {
    assertRecordsActive(registry, records);
    try {
      const tools = extension(context).map((tool) => guardedTool(registry, records, tool));
      assertRecordsActive(registry, records);
      return tools;
    } catch (error) {
      assertRecordsActive(registry, records);
      throw error;
    }
  };
}

export function guardedRunInterceptor(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  interceptor: RunInterceptor,
): RunInterceptor {
  return Object.freeze({
    ...interceptor,
    attach(context: Parameters<RunInterceptor['attach']>[0]) {
      assertRecordsActive(registry, records);
      const dispose = interceptor.attach(context);
      try {
        assertRecordsActive(registry, records);
      } catch (error) {
        try {
          dispose?.();
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], '插件拦截器装配漂移且清理失败。', {
            cause: error,
          });
        }
        throw error;
      }
      if (dispose === undefined || registry === undefined) {
        return dispose;
      }
      let unsubscribe: () => void = () => undefined;
      const disposeOnce = createDisposer(() => {
        unsubscribe();
        dispose();
      });
      unsubscribe = registry.onDrain((plugin) => {
        if (
          records.some(
            (record) =>
              record.plugin.id === plugin.id &&
              record.plugin.version === plugin.version &&
              record.plugin.generation === plugin.generation,
          )
        ) {
          disposeOnce();
        }
      });
      return disposeOnce;
    },
  });
}

function guardedInstallation(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  installation: AgentInstallation,
): AgentInstallation {
  return Object.freeze({
    ...installation,
    ...(installation.tools === undefined
      ? {}
      : { tools: installation.tools.map((tool) => guardedTool(registry, records, tool)) }),
    ...(installation.interceptors === undefined
      ? {}
      : {
          interceptors: installation.interceptors.map((interceptor) =>
            guardedRunInterceptor(registry, records, interceptor),
          ),
        }),
    ...(installation.prepare === undefined
      ? {}
      : {
          async prepare() {
            assertRecordsActive(registry, records);
            await installation.prepare?.();
            assertRecordsActive(registry, records);
          },
        }),
    ...(installation.claim === undefined
      ? {}
      : {
          claim(...args: Parameters<NonNullable<AgentInstallation['claim']>>) {
            assertRecordsActive(registry, records);
            const claimed = installation.claim?.(...args) ?? args[0];
            assertRecordsActive(registry, records);
            return claimed;
          },
        }),
  });
}

export function guardedAgentExtension(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  extension: AgentExtension,
): AgentExtension {
  return (context) => {
    assertRecordsActive(registry, records);
    const installation = extension(context);
    assertRecordsActive(registry, records);
    return installation === undefined
      ? undefined
      : guardedInstallation(registry, records, installation);
  };
}
