/**
 * `src/tools/` —— 内置工具面（design `topos-agent-loop` D5）。
 *
 * 划分：
 *  - `types.ts`     工具接口、结果形态与失败分类码；
 *  - `ports.ts`     文件访问、子进程、技能三个端口（无缺省实现，见 `src/node/`）；
 *  - `guard.ts`     两道守卫：工作区边界与**沙箱执行完整性的核对**；
 *  - `ledger.ts`    「先读后写」登记册；
 *  - `output.ts`    超阈输出的统一出口（落对象库 + 截断预览）；
 *  - `match.ts`     零匹配时的最接近候选；
 *  - `fs-read.ts` / `fs-write.ts` / `fs-edit.ts` / `search.ts` / `bash.ts` / `skill.ts`；
 *  - `registry.ts`  默认工具表（**不含子代理类入口**）。
 *
 * 本桶转出工厂，与 `src/exec/` 的规矩不同：工具没有「拿到工厂就能绕开边界」的问题——
 * 边界由 `ToolContext.policy` 与沙箱接缝携带，而它们都是调用时才注入的。
 */
export type {
  ShellDialect,
  Tool,
  ToolContext,
  ToolErrorCode,
  ToolInputSchema,
  ToolAttachmentRef,
  ToolResult,
  ToolSecurityDeclaration,
} from './types.js';
export { TOOL_ERROR_CODES, ToolConfigError } from './types.js';

export type {
  ProcessRunRequest,
  ProcessRunResult,
  ProcessRunner,
  WorkspaceFileEntry,
  WorkspaceFs,
} from './ports.js';

export type { ReadLedger } from './ledger.js';
export { createReadLedger } from './ledger.js';

export type { PathGuardOutcome, RuntimeWriteAccess } from './guard.js';
export {
  assertEnforcementRequirement,
  assertReadableRoots,
  assertRuntimeWriteAccess,
  checkEnforcement,
  credentialPathsOf,
  guardConfinedReadPath,
  guardReadablePath,
  guardRuntimeWritePath,
  guardReadPath,
  guardWriteMode,
  guardWritePath,
} from './guard.js';

export { FS_SCOPES, type FsScope, type FsWriteOptions } from './fs-scope.js';

export type { ClosestOptions, SnippetCandidate } from './match.js';
export { findClosestSnippets } from './match.js';

export { createReadTool, type ReadToolOptions } from './fs-read.js';
export { createWriteTool } from './fs-write.js';
export { createEditTool } from './fs-edit.js';
/*
 * `Skill` **搬去了 `@topos/plugin-skill`**，连同 `SkillSource` 这个端口：core 既不再
 * 有那个工具，也不再有 `WorkspaceContext.skills` 这个字段，端口留在这里就是一个
 * 没有消费者的类型。装配同样走 `toolExtensions`——技能来源的缺省是三层叠加
 * （工作区 > 用户级 > 包自带），而第一层要 `RunContext` 才拿得到。
 */

export type { BashToolOptions } from './bash.js';
export { createBashTool } from './bash.js';

export type { SearchCommandRequest, SearchCommands, SearchToolOptions } from './search.js';
export { POSIX_SEARCH_COMMANDS, createGlobTool, createGrepTool } from './search.js';
export type { SearchEngine, SearchRunLimits } from './search-fs.js';
export { COMMAND_TOOL_NAMES, isCommandTool, type CommandToolName } from './types.js';
export { defaultToolNamesFor } from './registry.js';
export { createPowerShellTool } from './bash.js';
export { createWorkspaceSearchEngine } from './search-fs.js';

export type { ContextToolName, DefaultToolName, DefaultToolsOptions } from './registry.js';
export { CONTEXT_TOOL_NAMES, DEFAULT_TOOL_NAMES, createDefaultTools } from './registry.js';

/*
 * 长驻进程：注册表 + 两个配套工具。**注册表按会话建**（宿主那边有池子），
 * 因此它是转出去的东西里少数几个不属于进程层的——理由写在 `background.ts` 文件头。
 */
export type {
  BackgroundProcesses,
  BackgroundProcessesOptions,
  BackgroundReadResult,
  BackgroundSnapshot,
  BackgroundStartSpec,
  BackgroundStatus,
} from './background.js';
export {
  BACKGROUND_TIMEOUT_MS,
  DEFAULT_BACKGROUND_OUTPUT_CHARS,
  createBackgroundProcesses,
} from './background.js';
export { BACKGROUND_TOOL_NAMES, createBackgroundTools } from './background-tools.js';

/*
 * 流程两件套**搬去了 `@topos/plugin-workflow`**。它满足搬家的全部前提（零会话事件、
 * 零协议事件、零接缝、零 loop 钩子、零自有存储），装配走 `ToolSuiteConfig.toolExtensions`。
 */

/*
 * 记忆三件套**搬去了 `@topos/plugin-memory`**，装配同样走 `toolExtensions`。
 */

/*
 * 团队两套（黑板 / 管理面）、子代理三件套、工作项四件套**分别搬去了
 * `@topos/plugin-team` / `-subagent` / `-work`**，装配一律走 `toolExtensions`。
 * core 因此不再认识 `WorkStore`、`Blackboard`、`SubagentRegistry` 这几个类型。
 */

/*
 * 溢出内容的回读（`blob_read`）**搬去了 `@topos/plugin-context`**：它与产生溢出的
 * 那条策略是同一块能力的两半，分开住等于让"截断了"与"读得回来"由两个包各自决定。
 * 名字仍留在 `CONTEXT_TOOL_NAMES` 里——那张表回答的是"专家白名单要放行谁"，
 * 是 core 的判定，与谁实现它无关。
 */

/*
 * 产物三件套（发布 / 检索 / 取回）**搬去了 `@topos/plugin-artifact`**，装配同样走
 * `toolExtensions`——它们各要一份工作区级的资料库，而那本来就不在默认工具表能拿到的
 * 东西里（`ARTIFACT_TOOL_NAMES` 从前刻意不在 `DEFAULT_TOOL_NAMES` 里，正是这个理由）。
 * 三个名字仍在 `DEFAULT_TOOL_KINDS` 里——那张表回答的是"界面画一行时用什么图标"，
 * 而那个类别会随 `tool.started` 进只追加的会话日志，与谁实现它无关。
 */
