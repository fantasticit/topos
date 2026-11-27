/**
 * **部署方要用的那几件东西**，单开一个窄入口（`@topos/core/deploy`）。
 *
 * 这里放的是同一类知识：*这台机器上，模型写的命令由谁来解释、以什么环境跑*。
 * 它既不是协议（浏览器端引不到 `node:`），也不该从根入口转出——理由与既有窄入口
 * 相同，而且更要紧的那一条是**只想公开这一件事**：整个 `src/node/` 是适配层，
 * 其余领域来源工厂仍然不该被宿主直接拿到。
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
/**
 * `AGENT_RUNTIMES_ENV` 与它产出的那张表**一起转出**：宿主要按名字读回那一格
 * （诊断页、提示词那句「看 `TOPOS_RUNTIMES`」都指着它），而把字面量抄一遍的话，
 * 改名那天两边会安静地对不上——环境表里有一格没人读，模型看的是一格空的。
 */
export {
  AGENT_RUNTIMES_ENV,
  buildAgentProcessEnv,
  CREDENTIAL_KEY_PATTERN,
  OWN_NAMESPACE_PATTERN,
  type AgentProcessEnvInput,
} from './agent-env.js';

/** 宿主自己要跑一个不经沙箱的一次性进程时用（取用户 shell 的 `PATH`）。 */
export { createNodeProcessRunner } from './process-runner.js';
/**
 * **缺省可写集合**：与上面两条同一类知识（这台机器上，模型的命令能碰哪儿），
 * 且同样必须两个宿主共用一份——各写一份的分叉形态是"命令行里装得上依赖、
 * 客户端里装不上"，而两边的代码都看不出哪儿错了。
 *
 * `ensureWritableRootsByMode` / `writableRootsByModeFor` 是同一件事的第二问：**按沙箱档位
 * 能写哪儿**，主运行与派生运行共用。它同样两个宿主共用，分叉形态是"命令行里交得出产出、
 * 客户端里交不出"。
 */
export {
  defaultWritableRootsFor,
  ensureRunWritableRoots,
  ensureWritableRootsByMode,
  writableRootsByModeFor,
  type DefaultWritableRootsInput,
  type RunWritableRoots,
  type RunWritableRootsInput,
  type WritableRootsByModeInput,
} from './writable-roots.js';
export type { WritableRootsByMode } from '../exec/policy.js';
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
export { createDefaultTools, type DefaultToolsOptions } from '../tools/registry.js';
export {
  describeBuiltinTools,
  filterBuiltinTools,
  type BuiltinToolDescriptor,
} from '../tools/builtin-descriptors.js';

/**
 * **「`.topos` 里这个文件改不得吗」的唯一判定**，工具面与宿主的边界表共用它。
 *
 * 从这个入口转出而不是根入口，理由与上面那条一字不差：它是**部署方**要用的东西——
 * 宿主的边界表要在 `Bash` 那条路上问同一个问题（受限进程里的 `rm` 归沙箱管，
 * 而沙箱在完全访问模式下什么都不管，那时边界表是唯一还会说话的一层）。
 *
 * 宿主自己写一份的下场不报错：`.topos` 的布局改一次，两份判定安静地分叉，
 * 而分叉的表现是某天一条 `rm` 把捆绑的 Node 删了，应用再也起不来。
 */
export { runtimeCriticalPaths, runtimeCriticalReason } from '../scope/runtime-access.js';
export { createLocalHistoryMaintenance } from '../store/local/history-maintenance.js';
export type {
  LocalHistoryMaintenancePort,
  HistoryFileSnapshot,
  HistoryMaintenanceReceipt,
} from '../store/maintenance-types.js';
