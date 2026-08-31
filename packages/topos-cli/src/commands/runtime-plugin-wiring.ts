import type { AgentConfig, ToolExtension } from '@topos/core';

/** 组合根只合并已归属的通用贡献，插件领域配置由各 runtime contribution 产出。 */
export function pluginWiringOf(
  pluginTools: readonly ToolExtension[],
  pluginPromptFlags: Readonly<Record<string, boolean>>,
): Partial<AgentConfig> {
  return { toolExtensions: pluginTools, promptContext: { flags: pluginPromptFlags } };
}
