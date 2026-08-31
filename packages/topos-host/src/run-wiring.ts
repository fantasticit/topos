import type { AgentConfig } from '@topos/core';
import type { ToposHost } from './host.js';
import { kernelPluginPromptFlagsOf, kernelPluginToolsOf } from './kernel-plugins.js';

/** 桌面部署的缺省轮数预算；能力配置由插件的运行时贡献自行负责。 */
export const DEFAULT_TURN_BUDGET = 3000;

/** 静态工具与提示词声明进入基础配置；有运行上下文的贡献由统一 installer 随后合并。 */
export async function runWiringOf(host: ToposHost): Promise<Partial<AgentConfig>> {
  return {
    toolExtensions: await kernelPluginToolsOf(host),
    promptContext: { flags: await kernelPluginPromptFlagsOf(host) },
  };
}
