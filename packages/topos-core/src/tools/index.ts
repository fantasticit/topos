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
  ToolResult,
} from './types.js';
export {
  IMAGE_DESCRIBE_TOOL_NAME,
  createImageDescribeTool,
  imageMediaTypeOf,
} from './image-describe.js';

export { TOOL_ERROR_CODES, ToolConfigError } from './types.js';

export type {
  ProcessRunRequest,
  ProcessRunResult,
  ProcessRunner,
  SkillSource,
  VisionSeam,
  WorkspaceFileEntry,
  WorkspaceFs,
} from './ports.js';

export type { ReadLedger } from './ledger.js';
export { createReadLedger } from './ledger.js';

export type { PathGuardOutcome } from './guard.js';
export { assertEnforcementRequirement, checkEnforcement, guardWorkspacePath } from './guard.js';

export type { ClosestOptions, SnippetCandidate } from './match.js';
export { findClosestSnippets } from './match.js';

export { createReadTool } from './fs-read.js';
export { createWriteTool } from './fs-write.js';
export { createEditTool } from './fs-edit.js';
export { createSkillTool, type SkillToolOptions } from './skill.js';

export type { BashToolOptions } from './bash.js';
export { createBashTool } from './bash.js';

export type { SearchCommandRequest, SearchCommands, SearchToolOptions } from './search.js';
export { POSIX_SEARCH_COMMANDS, createGlobTool, createGrepTool } from './search.js';
export type { SearchEngine, SearchRunLimits } from './search-fs.js';
export { COMMAND_TOOL_NAMES, isCommandTool, type CommandToolName } from './types.js';
export { defaultToolNamesFor } from './registry.js';
export { createPowerShellTool } from './bash.js';
export { createWorkspaceSearchEngine } from './search-fs.js';

export type {
  ArtifactToolName,
  ContextToolName,
  DefaultToolName,
  DefaultToolsOptions,
} from './registry.js';
export {
  ARTIFACT_TOOL_NAMES,
  CONTEXT_TOOL_NAMES,
  DEFAULT_TOOL_NAMES,
  createDefaultTools,
} from './registry.js';

/**
 * 流程两件套与团队黑板两件套。装配点同样在组合根——它们要工作区级的模板来源与团队配置。
 */
export type { WorkflowToolName, WorkflowToolsOptions } from './workflow-tools.js';
export { WORKFLOW_TOOL_NAMES, createWorkflowTools } from './workflow-tools.js';
export type { MemoryToolName, MemoryToolStore, MemoryToolsOptions } from './memory-tools.js';
export { MEMORY_SEARCH_MORE_NOTE, MEMORY_TOOL_NAMES, createMemoryTools } from './memory-tools.js';

export type { TeamToolName, TeamToolsOptions } from './team-tools.js';
export { TEAM_TOOL_NAMES, createTeamTools } from './team-tools.js';

/**
 * 子代理两件套。装配点同样在组合根：它们要一份会话级的账本与工作项存储。
 */
export type { SubagentToolName, SubagentToolsOptions } from './subagent-tools.js';
export {
  SUBAGENT_CONTAINER_ID,
  SUBAGENT_TOOL_NAMES,
  createSubagentTools,
} from './subagent-tools.js';

/**
 * 工作项三件套。与产物三件套同规矩：装配点在组合根——它们要一份会话级的工作项存储，
 * 而那要到会话层才装配得出来。
 */
export type { WorkToolName, WorkToolsOptions } from './work-tools.js';
export { WORK_TOOL_NAMES, createWorkTools } from './work-tools.js';

/**
 * 溢出内容的回读。白名单来自**会话日志的投影**而不是进程内缓存——
 * 缓存意味着进程一重启，历史里那些定位符就全成了模型读不了的死字符串。
 */
export type {
  BlobReadToolOptions,
  RecordedLocatorSource,
  RecordedLocators,
  RecordedSpill,
} from './blob-read.js';
export {
  BLOB_END_NOTE,
  BLOB_MORE_NOTE,
  BLOB_READ_TOOL_NAME,
  createBlobReadTool,
  createSessionRecordedLocators,
  recordedSpillsOf,
} from './blob-read.js';

/**
 * 产物三件套。转出工厂与其余工具同规矩——它们不持有边界，
 * 资料库与溯源都由装配点注入。
 */
export type { ArtifactPublishToolOptions } from './artifact-publish.js';
export { ARTIFACT_PUBLISH_TOOL_NAME, createArtifactPublishTool } from './artifact-publish.js';
export type { ArtifactSearchToolOptions } from './artifact-search.js';
export { ARTIFACT_SEARCH_TOOL_NAME, createArtifactSearchTool } from './artifact-search.js';
export type { ArtifactReadToolOptions } from './artifact-read.js';
export { ARTIFACT_READ_TOOL_NAME, createArtifactReadTool } from './artifact-read.js';
