/**
 * **部署方要用的那几件东西**，单开一个窄入口（`@topos/core/deploy`）。
 *
 * 这里放的是同一类知识：*这台机器上，模型写的命令由谁来解释、以什么环境跑*。
 * 它既不是协议（浏览器端引不到 `node:`），也不该从根入口转出——理由与 `./skills`
 * 相同，而且更要紧的那一条是**只想公开这一件事**：整个 `src/node/` 是适配层，
 * `createNodeSkillSource` 那一批仍然不该被宿主直接拿到。
 *
 * 两个宿主（命令行与桌面）必须共用同一份解析。各写一份的下场不报错：同一台
 * Windows 上两个客户端对同一条命令的理解会分叉，而分叉只在 `[[ ]]` 这类写法上现形。
 */
export {
  AGENT_SHELL_ENV,
  resolveAgentShell,
  type AgentShell,
  type AgentShellInput,
  type ShellDialect,
} from './agent-shell.js';
export { buildAgentProcessEnv, type AgentProcessEnvInput } from './agent-env.js';
export {
  commandCapabilityOf,
  type CommandBlocker,
  type CommandCapability,
  type CommandCapabilityInput,
} from './command-capability.js';

/**
 * 命令工具的名字集合。
 *
 * 放在这个入口是因为它是同一条裁决的另一面：Windows 上壳换成 PowerShell，
 * 工具名就得跟着换（D-W1），于是所有「对命令工具做点什么」的宿主代码
 * （预算、批量删除守卫、输出呈现）都必须按集合判断，不能与 `'Bash'` 等值比较——
 * 等值比较在 Windows 上静默失效，而失效的表现是守卫不生效、预算不计数。
 */
export { COMMAND_TOOL_NAMES, isCommandTool, type CommandToolName } from '../tools/types.js';
export { defaultToolNamesFor } from '../tools/registry.js';
