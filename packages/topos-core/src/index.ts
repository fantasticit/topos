/**
 * `@topos/core` —— Topos 通用 agent 运行时。
 *
 * 本入口是**运行时**入口（Node）。浏览器侧请引 `@topos/core/protocol`，
 * 只有它保证零运行时依赖。
 *
 * ## 转出什么
 *
 * 各子模块的**类型与纯函数**在这里一并转出：命令行、后端适配器需要 `SessionEvent`、
 * `WorkItem`、`ModelRequest` 这类类型来接住上下文对象上的东西，逼它们去引包内
 * 深层路径（`@topos/core/dist/session/types.js`）等于把内部结构变成公开契约，
 * 此后连挪一个文件都是破坏性变更。
 *
 * ## 刻意**不**转出什么
 *
 * - **具体实现的工厂**（`createLocal*` / `createNode*`）。接缝的具体化只发生在
 *   组合根（design §4.1）——包外多一个装配点，就多一套绕开配置的实现，接缝也就白设了。
 *   要换后端，实现 `StorageProvider` / `PromptFileSystem` 传给 `createProcessContext`。
 *   机检见 `test/composition/seam-construction.test.ts`。
 * - **提供方选择器**（`selectStorageProvider` 一类）：拿到它就能在组合根之外造接缝。
 * - **出身戳的符号与登记表**（`PROVENANCE` / `mintMessage` / `sealRequest`）：
 *   拿到就能伪造"来自日志"的模型消息，是防伪机制的私有部分（见 `session/provenance.ts`）。
 * - **循环、模型客户端、工具面、审批闸门的装配函数**（`runAgentLoop` / `createModelClient` /
 *   `createDefaultTools` / `createApprovalGate` 一类）：**组合根的存在就是为了装配它们**。
 *   转出去等于承认包外还有第二条装配路径，而那条路径上没有生命周期分层、
 *   没有边界解析、没有"一次运行一份登记册"。消费者要的是 `createAgent(run, config)`，
 *   它把这一整套按四层作用域接好；要换其中任何一件，接缝都在配置里。
 *
 * 因此本入口的口径是：**类型 + 词汇表 + 纯函数 + 组合根**，没有装配函数。
 *
 * 转出方式一律是**具名转出**而非 `export *`：`export *` 会把将来新增的实现工厂
 * 自动泄漏出去，而那种泄漏没有任何一处会报错。
 */

// ── 协议：类型与编解码，Node 侧消费者一处引入即可 ──────────────────────────
export * from './protocol/index.js';

// ── 组合根：装配上下文的唯一入口 ──────────────────────────────────────────
export * from './composition/index.js';

/**
 * 技能正文的固定文件名。
 *
 * **转出的是常量，不是工厂**（`createNodeSkillSource` 仍然不在转出面上）：
 * 宿主要往 `<ws>/skills/` 里装东西，就得知道运行时按什么名字去读它，
 * 否则它只能自己抄一份字面量，而抄错的后果是装完了模型看不见。
 */
export { SKILL_FILE_NAME, WORKFLOW_FILE_NAME } from './protocol/paths.js';

/**
 * 引导文件：**数据根在哪**，跨宿主的一句话。
 *
 * 转出的是常量与纯读写，不是装配函数：每个宿主都要在**开任何东西之前**知道
 * 数据根落在哪，而这句话此前只长在命令行那一侧——桌面宿主因此完全不知道它，
 * 两端连目录都不是同一个。
 */
export {
  bootstrapFile,
  readBootstrap,
  writeBootstrap,
  type BootstrapDeps,
  type BootstrapRecord,
} from './node/bootstrap.js';

// ── 能力接缝注册表与三域事件 ──────────────────────────────────────────────
export type {
  Disposer,
  EventBus,
  EventDescriptor,
  EventDomain,
  EventMode,
  RegisterOptions,
  SerialEventDefinition,
  SerialListener,
  ServiceDefinition,
  ServiceDescriptor,
  ServiceRegistry,
  ToposRegistry,
  WaterfallEventDefinition,
  WaterfallInterceptor,
} from './registry/index.js';
export {
  EVENT_DOMAINS,
  EVENT_MODE_CONFLICT_CODE,
  EVENT_MODES,
  EventModeConflictError,
  SERVICE_UNAVAILABLE_CODE,
  ServiceUnavailableError,
  WATERFALL_IN_SESSION_CODE,
  combineDisposers,
  createDisposer,
  createRegistry,
  defineEvent,
  defineService,
  defineWaterfall,
  qualifiedName,
} from './registry/index.js';

// ── 存储三个面：只转接口与纯逻辑，本地实现留给组合根 ──────────────────────
export type {
  AppendResult,
  BlobEntry,
  BlobLocator,
  BlobRef,
  BlobStore,
  DocKey,
  DocStore,
  EventStore,
  RunIndex,
  RunLocation,
  SegmentInfo,
  SpillOptions,
  SpillResult,
  StoreErrorCode,
  StoredRecord,
  StreamId,
} from './store/index.js';
/**
 * 运行索引的**实例**由组合根装配好挂在 `ProcessContext.runIndex` 上，
 * 因此这里只转出键与判定这两个纯函数（宿主要枚举或清理索引时用得上），
 * 不转出 `createRunIndex`——那是装配函数，转出去就等于承认包外还有第二个装配点。
 */
export {
  RUN_INDEX_PREFIX,
  StoreError,
  TRUNCATION_MARKER,
  isIndexableRunId,
  runIndexKey,
  spillText,
} from './store/index.js';

// ── 作用域：路径解析与边界判定（沙箱阶段直接复用） ────────────────────────
export type {
  AgentHomeLayout,
  CreateSessionScopeInput,
  CreateWorkspaceManifestInput,
  CreateWorkspaceScopeInput,
  PathResolver,
  RealpathSync,
  ReadlinkSync,
  ResolveAgentHomeInput,
  ResolveWorkspaceRootOptions,
  ScopeDocStore,
  ScopeErrorCode,
  SessionPaths,
  SessionScope,
  UserPaths,
  WorkspaceBoundaryDetails,
  WorkspaceManifest,
  WorkspacePaths,
  WorkspaceScope,
} from './scope/index.js';
export {
  AGENT_HOME_DIRNAME,
  AGENT_HOME_ENV_VAR,
  EVENT_SEGMENT_PREFIX,
  EVENT_SEGMENT_SUFFIX,
  SCOPE_ERROR_CODES,
  ScopeError,
  WORKSPACE_MANIFEST_VERSION,
  WorkspaceBoundaryError,
  assertSafePathSegment,
  assertSessionCwd,
  containsPath,
  createAgentHomeLayout,
  createSessionScope,
  createWorkspaceManifest,
  createWorkspaceScope,
  formatEventSegmentName,
  isSafePathSegment,
  isScopeError,
  normalizeLexically,
  parseWorkspaceManifest,
  resolveAgentHome,
  resolveInWorkspace,
  resolveRealPath,
  resolveWithinWorkspace,
  resolveWorkspaceRoot,
  serializeWorkspaceManifest,
  readWorkspaceManifest,
  writeWorkspaceManifest,
} from './scope/index.js';

// ── 进程沙箱：接缝类型、策略解析与失败归因 ────────────────────────────────
/**
 * 刻意**不**转出 `createSandbox` 与任何后端工厂（`createSeatbeltBackend` 一类）：
 * 后端链的组装是组合根的事，包外多一个装配点就多一条绕过配置的路径。
 * 要换实现，把 `SandboxSeam` 传给 `createProcessContext({ sandbox })`。
 */
export type {
  ClassifierRules,
  ConfinedArgv,
  ConfinedSandboxMode,
  ExecutionAttribution,
  ExecutionOutcome,
  ExecutionVerdict,
  ResolveSandboxPolicyInput,
  ResolvedSandboxPolicy,
  RunnerFailureRule,
  SandboxBackend,
  SandboxEnforcement,
  SandboxErrorCode,
  SandboxExecutionPolicy,
  SandboxHost,
  SandboxMode,
  SandboxModeSource,
  SandboxPolicy,
  SandboxProbeDisposition,
  SandboxSeam,
  SandboxTelemetrySink,
} from './exec/index.js';
export {
  CONFINED_LOCALE_ENV,
  CONFINED_SANDBOX_MODES,
  EXECUTION_VERDICTS,
  POSIX_ENV_EXEC_PATH,
  SANDBOX_ENFORCEMENTS,
  SANDBOX_ERROR_CODES,
  SANDBOX_MODES,
  SANDBOX_MODE_SOURCES,
  SANDBOX_PROBE_DISPOSITIONS,
  SANDBOX_TELEMETRY_KEYS,
  SandboxError,
  SandboxUnavailableError,
  UNRESTRICTED_SANDBOX_MODE,
  assertConfinedPolicy,
  classifyExecution,
  isConfinedMode,
  isSandboxError,
  isUnrestricted,
  resolveSandboxPolicy,
  writableRootsFor,
} from './exec/index.js';

// ── 会话日志、投影与「模型可见即已记录」不变量 ────────────────────────────
export type {
  AssembleOptions,
  AssistantMessageEvent,
  BlobBlock,
  BookkeepingEvent,
  CompactionSummaryEvent,
  DeriveOptions,
  ForkSessionInput,
  InvariantMode,
  InvariantOptions,
  InvariantReport,
  InvariantViolation,
  InvariantViolationCode,
  MemoryInjectedEvent,
  MemoryScope,
  MessageAttachment,
  MessageOrigin,
  ModelContentBlock,
  ModelHistory,
  ModelMessage,
  ModelRequest,
  ModelRequestAssembler,
  ModelRequestAssemblerOptions,
  ModelRole,
  ModelVisibleEvent,
  ModelVisibleEventType,
  RecordsOptions,
  SessionAppended,
  SessionErrorCode,
  SessionEvent,
  SessionEventType,
  SessionForkedEvent,
  SessionId,
  SessionLog,
  SessionLogOptions,
  SessionNoticeEvent,
  RunModelEvent,
  SessionStartedEvent,
  SystemPromptEvent,
  TextBlock,
  ToolCallRecord,
  ToolResultBlock,
  ToolResultEvent,
  ToolUseBlock,
  UserMessageEvent,
  WorkInjectedEvent,
} from './session/index.js';
export {
  INVARIANT_MODES,
  INVARIANT_VIOLATION_CODES,
  MEMORY_SCOPES,
  MODEL_ROLES,
  MODEL_VISIBLE_EVENT_TYPES,
  MODEL_VISIBLE_NOT_LOGGED,
  ModelVisibleNotLoggedError,
  SESSION_EVENT_APPENDED,
  SessionError,
  assertModelVisibleLogged,
  createModelRequestAssembler,
  deriveMessages,
  forkSession,
  isModelVisible,
  openSessionLog,
  replayEvents,
  streamIdForSession,
} from './session/index.js';

// ── 分节式系统提示词 ──────────────────────────────────────────────────────
export type {
  AssembledPrompt,
  AssembledSection,
  OrderRange,
  PromptChangeListener,
  PromptContext,
  PromptDirectory,
  PromptErrorCode,
  PromptFileSystem,
  PromptRegistry,
  PromptRegistryOptions,
  PromptSection,
  PromptSource,
  PromptSourceOptions,
  PromptWatcher,
  RecordSystemPromptOptions,
  RecordSystemPromptResult,
  SectionOrigin,
} from './prompt/index.js';
export {
  CORE_ORDER_RANGE,
  CORE_ORIGIN,
  PLUGIN_ORDER_RANGE,
  PromptError,
  SAFETY_SECTION_ORDER,
  assemblePrompt,
  assertOrderAllowed,
  assertUniqueIds,
  compareSections,
  createPromptRegistry,
  createPromptSource,
  loadPromptSections,
  parsePromptSection,
  promptHashOf,
  recordSystemPrompt,
  renderTemplate,
  sectionIdFromSource,
  systemPromptEventOf,
} from './prompt/index.js';

// ── 模型客户端：端点词汇表与判定 + 一份 OpenAI 形状的传输层，**不含客户端工厂** ──
/**
 * 传输层的**契约**必须转出去：`ModelTransport` / `ModelStreamChunk` / `ModelUsage`
 * 是写一个传输层的全部依据，宿主要接一个说别家方言的端点时靠它。
 *
 * `createOpenAITransport` 也在其列。**它不是"某个端点"，是一种线上形状**：OpenAI 的
 * 接口形状是当前的事实标准，绝大多数端点都提供兼容层，因此这一份适配器覆盖的是
 * 大多数端点而不是某一家。它自己仍然不认识任何端点——地址与凭证都是必填，
 * 且刻意不读环境变量。真正禁止出现在这里的是某个具体端点的工厂。
 *
 * `normalizeTransportUsage` 也在其列，且这是它存在的理由：多数兼容端点不回传缓存
 * 读写量，缺项在这一处补零并**如实记进 `filled`**，而不是每个传输层各写一行 `?? 0`
 * ——那样补出来的 0 无人记录，「端点不支持」与「这次真是 0」从此不可分（design D9）。
 * 上下文超限的措辞表同理——它是全包唯一靠匹配文本做出的判定，
 * 转出来才能被宿主审阅和补充。
 */
export type {
  Adaptation,
  AssembledCache,
  CacheSegment,
  CacheSegmentKind,
  ContextOverflowPhrase,
  OpenAITransportOptions,
  FailureCategory,
  ModelCallRequest,
  ModelCallResponse,
  ModelCallResult,
  ModelClient,
  ModelDegradation,
  ModelStopReason,
  ModelStreamChunk,
  ModelTelemetrySink,
  ModelTransport,
  ModelUsage,
  NormalizeUsageInput,
  NormalizedUsage,
  RedactOptions,
  RedactionRule,
  RetryOptions,
  RunStop,
  RunStopReason,
  ToolSchema,
  TransportContext,
  TransportRequest,
  UsageField,
} from './model/index.js';
export {
  CACHE_TELEMETRY_KEYS,
  CACHE_USAGE_FIELDS,
  CONTEXT_OVERFLOW_CODES,
  CONTEXT_OVERFLOW_PATTERNS,
  CONTEXT_OVERFLOW_PHRASES,
  FAILURE_CATEGORIES,
  MODEL_ERROR_CODES,
  MODEL_STOP_REASONS,
  MODEL_TELEMETRY_KEYS,
  MODEL_USAGE_FIELDS,
  ModelError,
  REDACTION_PLACEHOLDER,
  REDACTION_RULES,
  OPENAI_USAGE_WIRE_NAMES,
  OpenAIEndpointError,
  RETRY_POLICIES,
  RUN_STOP_REASONS,
  accumulateUsage,
  createOpenAITransport,
  isContextOverflowCode,
  isContextOverflowMessage,
  isModelError,
  isModelStopReason,
  normalizeTransportUsage,
  parseUsage,
  redactSecrets,
  resolveRunStop,
} from './model/index.js';

// ── 工具面：接口与词汇表，**具体工具的装配在组合根** ──────────────────────
/**
 * 宿主要注册自己的工具，需要的只有 `Tool` / `ToolContext` / `ToolResult` 三个类型
 * 与失败码表——边界与沙箱策略随 `ToolContext` 注入，工具自己不持有它们。
 * 内置工具的工厂不转出：装配它们要沙箱接缝、两个子进程端口与执行完整性要求，
 * 而那正是 `createToolSuite` 在组合根里做的事。
 */
export type {
  ProcessRunRequest,
  ProcessRunResult,
  ProcessRunner,
  SkillSource,
  Tool,
  ToolContext,
  ToolErrorCode,
  ToolInputSchema,
  ToolResult,
  WorkspaceFs,
} from './tools/index.js';
export {
  ARTIFACT_TOOL_NAMES,
  DEFAULT_TOOL_NAMES,
  TOOL_ERROR_CODES,
  ToolConfigError,
} from './tools/index.js';

// ── 上下文管理：溢出、压缩、临近提醒 ──────────────────────────────────────
/**
 * 全部是**挂在拦截点上的策略**。转出它们，是因为宿主要能决定装不装、按什么阈值装——
 * 而不是让每个宿主自己去 `bus.use(...)` 里手搓一份。
 */
// 与组合根同规矩：`context/index.ts` 本身是零 `export *` 的精挑清单，
// 泄漏风险在那一层就被挡住了，根桶再抄一遍只会多出一份必然漂移的副本。
export * from './context/index.js';

// ── 记忆 / 插件 / 附件：跨会话积累、三方扩展、多模态 ──────────────────────
/**
 * 三个 `index.ts` 同样是精挑清单。
 *
 * **转出的是接缝与纯逻辑**：记忆的存储与检索、插件的清单解析与宿主、附件的定位符存取，
 * 接的全是已装配好的接缝（`DocStore` / `BlobStore` / `ProcessRunner`），自己不碰任何实现。
 */
export * from './memory/index.js';
export * from './plugin/index.js';
export * from './attachment/index.js';

// ── 流程与团队：工作项树的模板来源 ────────────────────────────────────────
/**
 * 同上，两个 `index.ts` 都是精挑清单。
 *
 * **流程与团队都不是新机制**：前者产出一批工作项操作，后者产出一个"允不允许"的裁决。
 * 两者都不持有执行面，因此转出它们不构成第二条装配路径。
 */
export * from './workflow/index.js';
export * from './team/index.js';

// ── 专家与子代理：上下文防火墙 ────────────────────────────────────────────
/**
 * 同上，两个 `index.ts` 都是精挑清单。
 *
 * **转出的是账本、投递与专家解析，不是"起一个 agent"的第二条路**：
 * 执行那一半（起子会话）留在组合根，`createSubagentRegistry` 接的是一个**注入的
 * 启动函数**，自己不认识执行世界——它不构成第二个装配点。
 */
export * from './expert/index.js';
export * from './subagent/index.js';

// ── 工作项：一棵树，不是三套机制 ──────────────────────────────────────────
/**
 * 同上，`work/index.ts` 也是精挑清单。
 *
 * **转出的是纯逻辑与接缝，不是装配好的实例**：`createWorkStore` / `createJobManager`
 * 是工厂不假，但它们接的全是已装配好的接缝（`EventStore` / `ProcessRunner` / `BlobStore`），
 * 自己不碰任何实现——与 `createArtifactLibrary` 同一类，不构成第二条装配路径。
 */
export * from './work/index.js';

// ── 产物与资料库：交付面 ──────────────────────────────────────────────────
/**
 * 产物的词汇表、纯函数与资料库接口都转出去：宿主要呈现「这次产出了什么」、
 * 要实现下载端点、要按定位符取内容，靠的就是这些类型。
 *
 * **资料库的实例由组合根装配好挂在 `WorkspaceContext.artifacts` 上**，
 * 因此 `createArtifactLibrary` 也在其列——它不是一个绕开接缝的装配点：
 * 它接的就是 `EventStore` 与 `BlobStore` 两个已装配好的接缝，自己不碰任何实现。
 * 反过来，产物三件套的工具工厂不转出：装配它们要一份工作区级的资料库，
 * 而那正是 `createToolSuite` 在组合根里做的事。
 */
export type {
  Artifact,
  ArtifactErrorCode,
  ArtifactExportDeps,
  ArtifactExportInput,
  ArtifactExportLibrary,
  ArtifactExportOutcome,
  ArtifactFs,
  ArtifactId,
  ArtifactKind,
  ArtifactOrigin,
  ArtifactRecord,
  ArtifactVia,
  CollectOutputInput,
  CollectedArtifact,
  PublishArtifactInput,
  TombstoneReason,
} from './artifact/index.js';
export {
  ARTIFACT_ERROR_CODES,
  ARTIFACT_EXPORT_ACTION,
  ARTIFACT_KINDS,
  ARTIFACT_VIA,
  ArtifactError,
  DEFAULT_MEDIA_TYPE,
  DEFAULT_OUTPUT_DIRNAME,
  TOMBSTONE_REASONS,
  artifactPublishedEvent,
  artifactSupersededEvent,
  artifactViewOf,
  assertArtifactName,
  collectOutputDir,
  digestOf,
  exportArtifact,
  headsOf,
  historyOf,
  isArtifactError,
  isArtifactKind,
  isArtifactVia,
  kindOf,
  mediaTypeOf,
  publishFromWorkspace,
  resolveAutoSupersedes,
  supersededIds,
} from './artifact/index.js';

export type {
  ArtifactEntry,
  ArtifactLibrary,
  ArtifactLibraryOptions,
  ArtifactLookup,
  ArtifactQuery,
  ArtifactStatus,
  RebuildReport,
  RetentionEviction,
  RetentionPolicy,
  SweepOptions,
  SweepReport,
} from './library/index.js';
export {
  ARTIFACT_INDEX_STREAM,
  ARTIFACT_STATUSES,
  DEFAULT_RETENTION_POLICY,
  assertRetentionPolicy,
  createArtifactLibrary,
  explainLookup,
  filterEntries,
  planRetention,
  projectRecords,
  rebuildArtifactIndex,
  salvageIndex,
} from './library/index.js';

// ── 预览：接缝与降级形态（**核心不认识任何具体格式**） ─────────────────────
/**
 * `createPreviewSeam` 与文本摘录提供方**是转出的**，与"实现工厂不转出"那条不冲突：
 * 它们不是某个接缝的具体实现，而是接缝本身与它的一个零格式知识的缺省项。
 * 宿主要接自己的渲染器，实现 `PreviewProvider` 传给 `createPreviewSeam` 即可——
 * 认识格式的代码从此都在宿主那一侧，这正是 D9 要的形状。
 */
export type {
  ArtifactPreview,
  PreviewDegradeReason,
  PreviewDescriptor,
  PreviewInput,
  PreviewOutcome,
  PreviewProvider,
  PreviewSeam,
  PreviewSeamOptions,
  TextExcerptOptions,
} from './preview/index.js';
export {
  DEFAULT_EXCERPT_CHARS,
  DEFAULT_EXCERPT_LINES,
  PREVIEW_DEGRADE_REASONS,
  createPreviewSeam,
  createTextExcerptProvider,
  excerptText,
  isTextualMediaType,
} from './preview/index.js';

// ── 循环：拦截点、结果形态与三类分流（**不含 runAgentLoop**） ──────────────
/**
 * 四个拦截点必须转出：工作项注入、记忆注入、上下文提醒将来全部挂在它们上面，
 * 宿主拿不到定义就没法 `bus.use(...)`。三类分流同理——宿主要理解一次运行
 * 为什么终止，靠的是 `TOOL_FAILURE_CLASSIFICATION` 而不是匹配错误文案。
 */
export type {
  AgentEventSink,
  ClaimSource,
  LoopRunResult,
  PreStepDecision,
  PreStepPayload,
  ToolCallOutcome,
  ToolFailureClass,
  ToolKindResolver,
  ToolPostExecutePayload,
  ToolPreDecision,
  ToolPreExecutePayload,
  TurnOutcome,
  TurnRecord,
  TurnStoppingPayload,
} from './loop/index.js';
export {
  AGENT_PRE_STEP,
  AGENT_TURN_STOPPING,
  DEFAULT_MAX_TOOL_FAILURES,
  DEFAULT_MAX_TURNS,
  DEFAULT_TOOL_KINDS,
  DEGRADATION_NOTICE_CODES,
  LOOP_ERROR_CODES,
  TOOLS_POST_EXECUTE,
  TOOLS_PRE_EXECUTE,
  TOOL_FAILURE_CLASSES,
  TOOL_FAILURE_CLASSIFICATION,
  TURN_NOTICE_CODES,
  TURN_OUTCOMES,
  classifyToolFailure,
  countsAgainstBudget,
  isFatalFailure,
} from './loop/index.js';

// ── 审批与提问：**部署方要实现的三个通道类型** ────────────────────────────
/**
 * `BoundaryGuard` 尤其必须转出：**库不自带默认边界表**（design D7），
 * 不注入判定器即没有任何调用需要审批。这个后果只有在部署方看得见这个类型、
 * 并明知自己没传它的时候，才算是一个**选择**。
 */
export type {
  ApprovalCause,
  ApprovalContext,
  ApprovalGate,
  ApprovalOutcome,
  ApprovalSubject,
  AskCause,
  AskOutcome,
  AskResult,
  BoundaryGuard,
  InputResponder,
  PermissionAnswer,
  PermissionResponder,
} from './security/index.js';
export {
  APPROVAL_CAUSES,
  ASK_CAUSES,
  ASK_OUTCOMES,
  ASK_TOOL_NAME,
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_ASK_TIMEOUT_MS,
} from './security/index.js';
