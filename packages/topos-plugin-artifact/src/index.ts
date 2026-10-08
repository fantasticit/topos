/**
 * `@topos/plugin-artifact` —— 交付面：**产出了一件东西，它此后还找得回来**。
 *
 * 它此前是 `@topos/core` 的 `src/artifact/` + `src/library/` +
 * `src/tools/artifact-{publish,read,search}.ts` + `src/composition/artifacts.ts` +
 * `src/composition/user-library.ts` + `src/composition/interceptors.ts` 里那条收录器 +
 * `prompts/32-artifacts.md`，一共七处。硬切 C3a 之后连线上词汇表也归本包：发布与取代
 * 两种帧是本插件命名空间（`plugin.<pluginKey>.published|superseded`）下的 agent 事件，
 * 视图形状在 `artifact/view.ts`，平台协议不再声明它们。
 *
 * **一个装配字段都没留下**：`WorkspaceContext.artifacts`、`WorkspaceConfig.retention`、
 * `ToolSuiteConfig.artifactTools`、`ToolSuiteConfig.workItemId`、`AgentConfig.outputDir`、
 * `prompt-flags.ts` 里那一行，全都跟着走了。
 *
 * ## 各模块守什么
 *
 *  - `artifact/`：一个产物**怎么产生**——快照、媒体类型、版本链、协议投影、导出；
 *  - `library/`：一批产物**怎么留存**——只追加索引、墓碑、检索、保留策略、发布宣告；
 *  - `tools/`：四件套（起草 / 发布 / 检索 / 取回，前两个共用一条落点实现）；
 *  - `runtime.ts`：接进一次运行的那几样；
 *  - `register.ts`：约定输出目录的轮次末收录（进程级拦截器）；
 *  - `user-library.ts`：跨工作空间的总览。
 *
 * ## 公开 API 与行为激活分离
 *
 * 收录器只由 `./plugin` 的标准激活入口贡献；引类型、算法与常量不会改写全局表。
 * 运行装配仍要同时提供以下几样：
 *
 *  1. `extensions[ARTIFACT_CONFIG_KEY]` —— 不给即整块不装（没有工具、没有收录、没有那一节）；
 *  2. `toolExtensions: [artifactToolExtension()]`；
 *  3. `promptDirs` 加上 `artifactPromptDir()`；
 *  4. `promptContext.flags` 并进 `artifactPromptFlags(config)`。
 *
 * 第 2 与第 4 条**必须同进同出**：只给其中一样，得到的要么是"提示词教它用
 * `artifact_publish`、工具表里却没有"，要么是"工具在手却从没被告知过"。两种都不响。
 */
export type {
  Artifact,
  ArtifactErrorCode,
  ArtifactId,
  ArtifactKind,
  ArtifactOrigin,
  ArtifactPinRecord,
  ArtifactPublishRecord,
  ArtifactRecord,
  ArtifactTombstoneRecord,
  ArtifactVia,
  TombstoneReason,
} from './artifact/types.js';
export {
  ARTIFACT_ERROR_CODES,
  ARTIFACT_KINDS,
  ARTIFACT_VIA,
  ArtifactError,
  TOMBSTONE_REASONS,
  assertArtifactName,
  isArtifactError,
  isArtifactKind,
  isArtifactVia,
} from './artifact/types.js';

export { ARTIFACT_DIGEST_ALGORITHM, digestOf } from './artifact/digest.js';
export { DEFAULT_MEDIA_TYPE, kindOf, mediaTypeOf } from './artifact/media.js';
export type { ArtifactBlobReader, ArtifactBlobWriter, ArtifactFs } from './artifact/ports.js';

export type { PublishArtifactInput, SnapshotDeps } from './artifact/publish.js';
export { snapshotArtifact } from './artifact/publish.js';

export type { CollectOutputInput, CollectedArtifact } from './artifact/collect.js';
export {
  DEFAULT_OUTPUT_DIRNAME,
  collectOutputDir,
  type CollectOutcome,
} from './artifact/collect.js';
export {
  COLLECT_IGNORED_DIRS,
  COLLECT_IGNORED_NAMES,
  COLLECT_ROUND_LIMIT,
  collectLimitedMessageOf,
  isIgnoredCollectPath,
} from './artifact/collect-policy.js';
export { DEFAULT_DRAFTS_DIRNAME } from './artifact/index.js';

export type { AutoSupersedesInput } from './artifact/version.js';
export { headsOf, historyOf, resolveAutoSupersedes, supersededIds } from './artifact/version.js';

export {
  ARTIFACT_PUBLISHED_EVENT,
  ARTIFACT_SUPERSEDED_EVENT,
  artifactFrameOf,
  artifactPublishedEvent,
  artifactSupersededEvent,
  artifactViewOf,
  type ArtifactFrame,
  type ArtifactPreviewView,
  type ArtifactPublishedPayload,
  type ArtifactSupersededPayload,
  type ArtifactView,
} from './artifact/view.js';

export type {
  ArtifactExportDeps,
  ArtifactExportInput,
  ArtifactExportLibrary,
  ArtifactExportOutcome,
} from './artifact/export.js';
export { ARTIFACT_EXPORT_ACTION, exportArtifact } from './artifact/export.js';

export type { ArtifactEntry, ArtifactStatus, ProjectOptions } from './library/records.js';
export { ARTIFACT_STATUSES, artifactsOf, projectRecords } from './library/records.js';

export type { ArtifactLookup } from './library/tombstone.js';
export { explainLookup, lookupOf, tombstoneRecord } from './library/tombstone.js';

export type { ArtifactQuery } from './library/search.js';
export { filterEntries } from './library/search.js';

export type { RetentionEviction, RetentionPolicy } from './library/retention.js';
export {
  DEFAULT_RETENTION_POLICY,
  assertRetentionPolicy,
  planRetention,
} from './library/retention.js';

export type {
  ArtifactLibrary,
  ArtifactLibraryOptions,
  SweepOptions,
  SweepReport,
} from './library/library.js';
export { ARTIFACT_INDEX_STREAM, createArtifactLibrary } from './library/library.js';

export type { AnnouncePublicationsOptions, ArtifactAnnouncer } from './library/announce.js';
export { announcePublications } from './library/announce.js';
export { artifactHeadline, excerptLines, formatBytes, supersededText } from './cli-format.js';

/**
 * 产物四件套的工具工厂。**装配点要它们**：它们各要一份工作区级的资料库、或一个由
 * 部署决定的落点，而"这次运行的资料库 / 目录是哪一个"只有拿到 `RunContext` 才答得出来。
 */
export {
  ARTIFACT_DRAFT_TOOL_NAME,
  ARTIFACT_PUBLISH_TOOL_NAME,
  ARTIFACT_READ_TOOL_NAME,
  ARTIFACT_SEARCH_TOOL_NAME,
  ARTIFACT_TOOL_NAMES,
  createArtifactDraftTool,
  createArtifactPublishTool,
  createArtifactReadTool,
  createArtifactSearchTool,
  type ArtifactDraftToolOptions,
  type ArtifactPublishToolOptions,
  type ArtifactReadToolOptions,
  type ArtifactSearchToolOptions,
  type ArtifactToolName,
} from './tools/index.js';

export {
  ARTIFACT_COLLECT_FAILED_CODE,
  ARTIFACT_COLLECT_LIMITED_CODE,
  ARTIFACT_CONFIG_KEY,
  ARTIFACT_PLUGIN_ID,
  ARTIFACT_PROMPTS_DIR,
  ARTIFACT_PROMPT_FLAG,
  announcedArtifacts,
  artifactConfigOf,
  artifactLibraryFor,
  artifactPromptDir,
  artifactPromptFlags,
  artifactToolExtension,
  draftsDirnameOf,
  outputDirnameOf,
  type ArtifactHostConfig,
  type ArtifactRuntimeConfig,
} from './runtime.js';

export { searchUserArtifacts, type UserArtifactEntry } from './user-library.js';
