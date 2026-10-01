/**
 * 这一轮运行装到模型面前的**宿主自带工具**，以及它们各自那一格能力开关。
 *
 * 从 `run-driver.ts` 分出来是行数逼出来的，但这条线本来就该在：那边管的是"起一轮
 * 运行"的编排，这里管的是"这台机器允许模型动哪些东西"。**每一样都必须拨开关**——
 * 少拨一格没有任何现象，只是用户在插件页关掉的东西照样在模型手里。
 */
import path from 'node:path';

import { USER_SKILLS_DIRNAME, type InputResponder, type Tool } from '@topos/core';
import { createSkillInstallTool } from '@topos/plugin-skill';
import { EMPTY_MCP_CONFIG, readMcpConfig, type McpConfigDoc } from '@topos/plugin-mcp';

import { readDisabledCapabilities } from './capability-state.js';
import { connectorTools } from './connectors/tools.js';
import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import { capabilityEnabled, HOST_ENV_KEYS, type ToposHost } from './host.js';

/**
 * 这一轮真正装上的那些能力块。
 *
 * **一次读、多处用**：MCP 与连接器都要拿它拨自己那一格，各读各的既多一次磁盘、
 * 又给"两处读出不同答案"留了口子。
 */
export async function enabledCapabilitiesOf(host: ToposHost): Promise<ReadonlySet<string>> {
  return capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
}

export function readHostMcpConfig(
  host: ToposHost,
  enabledCapabilities: ReadonlySet<string>,
): Promise<McpConfigDoc> {
  return enabledCapabilities.has('mcp')
    ? readMcpConfig(host.process.docs)
    : Promise.resolve(EMPTY_MCP_CONFIG);
}

/**
 * 这次运行额外装哪些工具：**技能安装与连接器发送**，各自拨各自那一格。
 *
 * `extraTools` 这条口子的老毛病是它是**一个字段**，两处各写一个分支，后写的把前一个
 * 整个盖掉，而覆盖没有任何一处会报错——只是某一类工具在模型的表里悄悄消失。
 * 本文件的前身真的为它栽过一次，所以这里**一处产出**。
 *
 * **外观已经成了 `@topos/plugin-app-theme`**，走 `toolExtensions`（数组，不抢位），
 * 装配点在 `run-wiring.ts`。这里曾经还有沙箱插件贡献的工具（`enabledPluginTools`），
 * 整条机制已经退役：运行时装进来的插件现在走内核那条路（`kernel-plugins.ts`）。
 */
interface HostToolInput {
  readonly host: ToposHost;
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly enabledCapabilities: ReadonlySet<string>;
}

function skillInstallTool(input: HostToolInput): Tool {
  const tool = createSkillInstallTool({
    ask: input.ask,
    // 落点是用户级：技能跟着人走，装在工作区里的话换个工作区就得再装一遍。
    skillsDir: path.join(input.host.process.home, USER_SKILLS_DIRNAME),
    signal: input.signal,
  });
  return {
    ...tool,
    async execute(value, context) {
      const result = await tool.execute(value, context);
      if (result.ok) {
        input.host.emitCatalog();
      }
      return result;
    },
  };
}

export async function hostToolsOf(input: HostToolInput): Promise<readonly Tool[]> {
  const { host, ask, signal } = input;
  const skillInstall =
    host.pluginContributions === undefined &&
    capabilityEnabled(host.env, HOST_ENV_KEYS.skillInstall)
      ? [skillInstallTool(input)]
      : [];
  /*
   * **连接器这一格从前是漏的**：`connector_send` 会把工作区文件发到本机之外，
   * 而用户在插件页关掉这一块之后，只要历史绑定还在，工具照样装在模型手里。
   */
  const connectors = input.enabledCapabilities.has('connectors')
    ? await connectorTools(host, input.workspaceId, ask, signal, input.sessionId)
    : [];
  return [...skillInstall, ...connectors];
}
