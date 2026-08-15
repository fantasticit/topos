/**
 * `src/composition/` —— **组合根**（design §4.1）。
 *
 * 接缝定义了"谁提供什么"，组合根定义"谁把它们装配起来"。缺了这一节，
 * 循环、命令行、后端适配器会各自 `new` 一套实现，接缝形同虚设。
 *
 * 三条规矩：
 *
 *  1. **唯一的具体化点**。只有本目录按配置选择提供方并造出实例；其余模块一律
 *     接收已装配好的接缝。由 test/composition/seam-construction.test.ts 静态扫描
 *     强制，另有第二道闸：包的运行时入口根本不导出具体实现的工厂。
 *  2. **生命周期挂在作用域上**，四层各持各的（见 `lifecycle.ts` 的注释）：
 *     进程级 = 存储 / 路径解析 / 注册表；工作区级 = 清单 / 沙箱边界 / 事件流；
 *     会话级 = 日志 / 流 id / cwd；运行级 = 中止信号 / 遥测。
 *  3. **只向上引用**。上层不持有下层，失效沿引用链向上问出来。
 *
 * 装配顺序即嵌套顺序：
 *
 * ```ts
 * const runtime = createProcessContext({ home });
 * const workspace = await openWorkspaceContext(runtime, { userId, workspaceId });
 * const session = openSessionContext(workspace, { sessionId });
 * const run = beginRun(session, { runId });
 * ```
 */
export type { CompositionErrorCode } from './errors.js';
export { COMPOSITION_ERROR_CODES, CompositionError, isCompositionError } from './errors.js';

export type { Lifecycle, ScopeLevel } from './lifecycle.js';
export { SCOPE_LEVELS, assertActive } from './lifecycle.js';

export {
  BLOB_STORE_SEAM,
  DOC_STORE_SEAM,
  MODEL_TRANSPORT_SEAM,
  PATH_RESOLVER_SEAM,
  PREVIEW_SEAM,
  PROCESS_RUNNER_SEAM,
  PROMPT_FS_SEAM,
  SANDBOX_SEAM,
  SEARCH_RUNNER_SEAM,
  WORKSPACE_FS_SEAM,
} from './seams.js';

/**
 * 只转出提供方**接口**，不转出选择器与内置实现：能拿到选择器就能在组合根之外
 * 造接缝。要换后端，实现本接口并传给 `createProcessContext` 即可。
 */
export type { StorageProvider, StorageSelector } from './storage.js';

/** 同理：沙箱只转出配置形态，选择器与具体后端工厂都不出包。 */
export type { SandboxSelector } from './sandbox.js';

/** 同理：只转出选择器的**配置形态**与自带目录常量，不转出选择器函数本身。 */
export type { PromptFileSystemSelector, PromptWatcherSelector } from './prompts.js';
export { BUILTIN_OPTIONAL_PROMPTS_DIR, BUILTIN_PROMPTS_DIR } from './prompts.js';
export {
  BUILTIN_ASSETS_DIR,
  BUILTIN_EXPERTS_DIR,
  BUILTIN_SKILLS_DIR,
  BUILTIN_TEAMS_DIR,
  createBuiltinExperts,
  createBuiltinSkills,
  createBuiltinTeams,
  overlaySource,
} from './assets.js';
export {
  catalogOf,
  describeAsset,
  expertCatalogOf,
  skillCatalogOf,
  type CatalogOptions,
  type CatalogSource,
} from './catalog.js';

export type { PromptCapabilityConfig, PromptFlagName, PromptFlags } from './prompt-flags.js';
export { PROMPT_FLAG_NAMES, promptFlagsOf } from './prompt-flags.js';
export { assembleAgentPrompt, pickOptionalPromptSections } from './prompt-sections.js';

export type { ProcessConfig, ProcessContext } from './process.js';
export { createProcessContext } from './process.js';

export type { WorkspaceConfig, WorkspaceContext } from './workspace.js';
export { listSessionIds, listWorkspaceIds, openWorkspaceContext } from './workspace.js';

export type { SessionConfig, SessionContext } from './session.js';
export { openSessionContext } from './session.js';

export type { RunConfig, RunContext, RunTelemetry } from './run.js';
export { beginRun } from './run.js';

export type { TeamSuiteConfig, ToolSuite, ToolSuiteConfig } from './tools.js';
export { createToolSuite } from './tools.js';

export type { MemoryConfig } from './memory.js';
export {
  MEMORY_INJECT_FAILED_CODE,
  attachMemoryInjection,
  createMemoryStoreFor,
} from './memory.js';

export type { TeamLoadOptions } from './team.js';
export { TEAM_NOT_FOUND_CODE, TeamCompositionError, loadTeam } from './team.js';

export type { Agent, AgentConfig, AgentRunOptions } from './agent.js';
export { ARTIFACT_COLLECT_FAILED_CODE, createAgent } from './agent.js';
