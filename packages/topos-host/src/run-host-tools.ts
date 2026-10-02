/**
 * 这一轮运行装到模型面前的**宿主自带工具**，以及它们各自那一格能力开关。
 *
 * 从 `run-driver.ts` 分出来是行数逼出来的，但这条线本来就该在：那边管的是"起一轮
 * 运行"的编排，这里管的是"这台机器允许模型动哪些东西"。**每一样都必须拨开关**——
 * 少拨一格没有任何现象，只是用户在插件页关掉的东西照样在模型手里。
 */
import { EMPTY_MCP_CONFIG, readMcpConfig, type McpConfigDoc } from '@topos/plugin-mcp';

import { readDisabledCapabilities } from './capability-state.js';
import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import type { ToposHost } from './host.js';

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
