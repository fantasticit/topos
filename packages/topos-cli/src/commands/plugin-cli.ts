/**
 * 官方插件贡献的顶层命令在命令行组合根上的消费面。
 *
 * 这里只做三件事：保留核心命令名、从已裁决的贡献里按名查找、把宿主上下文交给插件。
 * 参数语法与退出码归插件自己；外部动态插件仍只在运行接入点加载，本轮不参与顶层 argv。
 */
import { activateKernelPluginDefinitions, createKernelPluginRegistry } from '@topos/core';
import type {
  KernelPluginDefinition,
  KernelPluginRegistry,
  KernelPluginRegistrar,
  PluginActivationFailure,
} from '@topos/core';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';
import { enabledPluginCapabilities } from './plugin-capabilities.js';
import type { EnvTable } from './config.js';

/**
 * 核心顶层命令的闭集。
 *
 * 别名 `-h/-v` 不是插件可注册的命令名，不进这张表。命令迁入插件时必须同时从
 * 参数解析分支与本表删除，否则插件会被正确地拒绝注册。
 */
export const CORE_COMMAND_NAMES = Object.freeze([
  'run',
  'replay',
  'report',
  'doctor',
  'init',
  'daemon',
  'ws',
]);

export type PluginCliCommands = KernelPluginRegistrar['cliCommands'];
export type PluginCliCommandContribution = PluginCliCommands[number];
export type PluginCliCapabilities = KernelPluginRegistrar['capabilities'];

/** 组合根造注册面时必须把核心闭集交进去；漏交会让插件覆盖核心命令。 */
export function createPluginCliRegistry(): KernelPluginRegistrar {
  return createKernelPluginRegistry({ reservedCliCommands: CORE_COMMAND_NAMES });
}

/** 激活编译期官方目录；外部动态插件仍不参与顶层 argv。 */
export async function builtinPluginCliContributions(
  definitions: readonly KernelPluginDefinition<KernelPluginRegistry>[] = BUILTIN_PLUGIN_MODULES,
  onFailure?: (failure: PluginActivationFailure) => void,
  env: EnvTable = {},
): Promise<{ readonly commands: PluginCliCommands; readonly capabilities: PluginCliCapabilities }> {
  const registry = createPluginCliRegistry();
  try {
    await activateKernelPluginDefinitions(registry, definitions, {
      provenance: 'builtin',
      ...(onFailure === undefined ? {} : { onFailure }),
    });
    const enabled = enabledPluginCapabilities(registry.capabilities, env);
    const capabilities = [...registry.capabilities];
    for (const { pluginId, contribution } of [...registry.capabilities]) {
      if (!enabled.has(contribution.id)) {
        registry.disposePlugin(pluginId);
      }
    }
    return { commands: [...registry.cliCommands], capabilities };
  } finally {
    registry.dispose();
  }
}

/** 需要命令集合的旧消费者继续使用同一安装路径。 */
export async function builtinPluginCliCommands(
  definitions?: readonly KernelPluginDefinition<KernelPluginRegistry>[],
  onFailure?: (failure: PluginActivationFailure) => void,
  env: EnvTable = {},
): Promise<PluginCliCommands> {
  return (await builtinPluginCliContributions(definitions, onFailure, env)).commands;
}

/** 顶层名命中的那一条。冲突已经由 registrar 在注册时拒绝，这里无需再裁决一次。 */
export function pluginCliCommandOf(
  name: string,
  contributions: PluginCliCommands,
): PluginCliCommandContribution | undefined {
  return contributions.find((one) => one.command.name === name);
}

/** 核心帮助之后的插件命令段。空目录不添加空标题。 */
export function pluginCliUsage(
  contributions: PluginCliCommands,
  capabilities: PluginCliCapabilities = [],
): string {
  const lines = contributions.flatMap(({ command }) => [
    `  topos ${command.name}                 ${command.summary}`,
    ...(command.usage ?? []),
  ]);
  const environment = capabilities.flatMap(({ contribution }) => [
    ...(contribution.envKey === undefined
      ? []
      : [
          `  ${contribution.envKey}    ${contribution.label ?? contribution.id}开关（设 0 关闭，依赖以插件声明为准）。`,
        ]),
    ...(contribution.environment ?? []).map((item) => `  ${item.key}    ${item.description}`),
  ]);
  return [
    lines.length === 0 ? '' : `\n官方插件命令：\n${lines.join('\n')}`,
    environment.length === 0 ? '' : `\n插件环境配置：\n${environment.join('\n')}`,
  ].join('');
}
