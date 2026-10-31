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

function guardedTool(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  tool: Tool,
): Tool {
  return Object.freeze({
    ...tool,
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

/**
 * 内层 `prepare` 已成功而代已失效：从 core 看是「这一条起跑失败」，不会再对它收场；守卫因此在拒绝之前
 * 自己调内层 `settle`，保持「内层 `prepare` 成功 ⇒ 内层 `settle` 必被调」（`prepare` 与 `settle` 成对）。
 * 收场也抛错时两个错误一起上抛；对外的说明沿用代失效那一条（它本就是面向用户的措辞，宿主会原样显示），
 * 收场的错误只留在 `errors` 里供诊断。
 */
async function assertActiveAfterPrepare(
  registry: PluginContributionRegistry | undefined,
  records: readonly OwnedPluginContribution[],
  installation: AgentInstallation,
): Promise<void> {
  try {
    assertRecordsActive(registry, records);
  } catch (error: unknown) {
    try {
      await installation.settle?.();
    } catch (settleError: unknown) {
      throw new AggregateError(
        [error, settleError],
        error instanceof Error ? error.message : String(error),
      );
    }
    throw error;
  }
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
            await assertActiveAfterPrepare(registry, records, installation);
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
