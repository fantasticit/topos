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
 * 流程正文的固定文件名。
 *
 * **转出的是常量，不是工厂**：宿主要往 `<ws>/workflows/` 里装东西，
 * 就得知道运行时按什么名字去读它，否则它只能自己抄一份字面量，而抄错的后果是
 * 装完了模型看不见。两个名字都在 `protocol/paths.ts` 里——它们是**布局**，
 * 与"哪个包在解释这个目录"无关（具体能力已经外置，
 * 流程已经搬去 `@topos/plugin-workflow`，而两条路径照样在这里）。
 */
export { WORKFLOW_FILE_NAME } from './protocol/paths.js';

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
  RunToolDefinition,
  RunToolsEvent,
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
  foldSessionApprovalRules,
  createSessionApprovalRuleReader,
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
  PromptSectionOverride,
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
  OVERRIDABLE_SECTION_ORDERS,
  PLUGIN_ORDER_RANGE,
  PromptError,
  SAFETY_SECTION_ORDER,
  applySectionOverrides,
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
  AuxiliaryPromptRequest,
  CacheSegment,
  CacheSegmentKind,
  ContextOverflowPhrase,
  EmbeddingTransportRequest,
  OpenAITransportOptions,
  FailureCategory,
  ModelCallRequest,
  ModelCallResponse,
  ModelCallResult,
  ModelCatalogEntry,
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
/*
 * **限流闸的工厂不从这里转出**，走 `@topos/core/rate-limit` 这个窄入口，
 * 理由与 `./deploy` 一字不差：本文件已经顶到 `max-lines` 的 500 行
 * 上限，加不进去。宿主要造那**一个**被父子代理共用的闸，从那个入口引。
 */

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
  Tool,
  ToolAttachmentRef,
  ToolContext,
  ToolErrorCode,
  ToolInputSchema,
  ToolResult,
  ToolSecurityDeclaration,
  WorkspaceFs,
} from './tools/index.js';
export { DEFAULT_TOOL_NAMES, TOOL_ERROR_CODES, ToolConfigError } from './tools/index.js';
/*
 * 长驻进程的注册表**要转出来**，与内置工具的工厂不同：它由宿主**按会话**建一份
 * （工厂造出来的东西按运行走，而"活过本轮"正是它的全部意义），因此组合根之外的
 * 那一层——宿主的会话表——必须够得着它。
 */
export type { BackgroundProcesses, BackgroundSnapshot } from './tools/index.js';
export { createBackgroundProcesses } from './tools/index.js';

/*
 * **上下文管理（溢出 / 压缩 / 临近提醒）与分级记忆已经不在这里了**：
 * 它们住在 `@topos/plugin-context` 与 `@topos/plugin-memory`，各自经
 * `@topos/core/extension` 把投影规则、拦截器与提示词节挂回来。宿主要装它们，
 * 引那两个包；core 的这个入口从此不认识"压缩"与"记忆"这两个词。
 */

// ── 插件：三方扩展 ────────────────────────────────────────────────────────
/**
 * `plugin/index.ts` 是精挑清单。**转出的是清单解析与策略推导**，
 * 接的全是已装配好的接缝（`ProcessRunner`），自己不碰任何实现。
 */
export * from './plugin/index.js';

/*
 * 内核路的 Node 侧（发现 / 内容摘要 / 授信账本落盘）**刻意不在这里转出**：
 * `createNodePluginTrustStore` 是一个具体实现的工厂，转出它就等于在包外开了第二个
 * 装配点——`test/composition/seam-construction.test.ts` 那条跳闸正是为此存在，
 * 而它当场逮住了本轮第一版。宿主要的那一个是组合根的 `bootKernelPlugins`，
 * 随 `composition/index.js` 一起出去。
 */

// ── 专家：一组能力的命名组合 ──────────────────────────────────────────────
/**
 * `expert/index.ts` 是精挑清单。**转出的是解析与实例化，不是"起一个 agent"的第二条路**。
 */
export * from './expert/index.js';

/*
 * **工作项、子代理、团队已经不在这里了**：它们住在 `@topos/plugin-work` /
 * `@topos/plugin-subagent` / `@topos/plugin-team`，各自经 `@topos/core/extension`
 * 把投影规则、拦截器、执行体与提示词节挂回来。宿主要装它们，引那三个包；
 * core 的这个入口从此不认识"工作项"、"子代理"与"团队"这三个词。
 *
 * 留在 core 的只有**词汇表**：`WorkInjectedEvent` / `SubagentReportEvent` /
 * `MemberWakeupEvent` 三条会话事件的类型（已冻进 v1、已写进历史会话日志），
 * 以及 `@topos/core/protocol` 里那一整套线上形状——`protocol/` 零运行时依赖是它
 * 存在的全部理由，而 webview 引的正是它。
 */

/*
 * **交付面（产物与资料库）已经不在这里了**：它住在 `@topos/plugin-artifact`——
 * 快照与版本链、工作区级索引、三件套工具、约定输出目录的收录、跨工作空间的总览，
 * 全部跟着走了，连同 `WorkspaceContext.artifacts` 这个硬字段。宿主要装它，引那个包。
 *
 * 留在 core 的只有**词汇表**：`ArtifactView` / `ArtifactPublishedEvent` /
 * `ArtifactSupersededEvent`（协议次版本 6 就是为它们抬的，已经冻进 v1）住在
 * `@topos/core/protocol`，而 webview 引的正是它。工具类别由插件工具自身声明；
 * core 不再按产物工具的名字维护映射。
 */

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
  RequestPayload,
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
export type {
  ToolPresentationMaterializationSnapshot,
  ToolPresentationMaterializationStatus,
  ToolPresentationRecoveryOptions,
} from './loop/index.js';
export {
  recoverPendingToolPresentations,
  toolPresentationMaterializationSnapshot,
} from './loop/index.js';
export {
  AGENT_PRE_STEP,
  AGENT_REQUEST,
  AGENT_TURN_STOPPING,
  DEFAULT_MAX_RETRYABLE_FAILURES,
  DEFAULT_MAX_RUN_FIXED_FAILURES,
  DEFAULT_MAX_TRUNCATED_TOOL_STEPS,
  DEFAULT_MAX_TOOL_FAILURES,
  DEFAULT_MAX_TURNS,
  DEFAULT_TOOL_KINDS,
  DEGRADATION_NOTICE_CODES,
  LOOP_ERROR_CODES,
  NOT_INVOCABLE_EXIT_CODES,
  RUN_FIXED_FAILURE_CODES,
  TOOLS_POST_EXECUTE,
  TOOLS_PRE_EXECUTE,
  TOOL_FAILURE_CLASSES,
  TOOL_FAILURE_CLASSIFICATION,
  TURN_NOTICE_CODES,
  TURN_OUTCOMES,
  classifyToolFailure,
  countsAgainstBudget,
  countsAgainstRetryBudget,
  isFatalFailure,
  isRunFixedFailure,
} from './loop/index.js';

// ── 审批与提问：**部署方要实现的三个通道类型** ────────────────────────────
/**
 * `BoundaryGuard` 尤其必须转出：**库不自带默认边界表**（design D7），
 * 不注入判定器即没有任何调用需要审批。这个后果只有在部署方看得见这个类型、
 * 并明知自己没传它的时候，才算是一个**选择**。
 */
export type {
  ApprovalCause,
  ApprovalAuditRuntime,
  ApprovalAuditOptions,
  ApprovalContext,
  ApprovalDecisionSource,
  ApprovalGate,
  ApprovalMode,
  ApprovalModeSource,
  ApprovalOutcome,
  ApprovalPolicyDecision,
  ApprovalPolicyInput,
  ApprovalPolicyRuntime,
  ApprovalRule,
  ApprovalRuleStore,
  ApprovalSettingsDocument,
  ApprovalSubject,
  AskCause,
  AskOutcome,
  AskResult,
  UnattendedPreapproval,
  BoundaryGuard,
  InputResponder,
  LoadedApprovalPolicy,
  PermissionAnswer,
  PermissionResponder,
  EffectiveApprovalSettings,
  PersistableApprovalOptions,
  SecurityAuditEvent,
  SecurityAuditEventType,
  SecurityAuditPage,
  SecurityAuditQuery,
  SecurityAuditStore,
  SecurityAuditStoreOptions,
  ToolEffect,
  PreparedApprovalPolicy,
} from './security/index.js';
export {
  APPROVAL_DECISION_SOURCES,
  APPROVAL_MODES,
  APPROVAL_MODE_SOURCES,
  APPROVAL_CAUSES,
  ASK_CAUSES,
  ASK_OUTCOMES,
  ASK_TOOL_NAME,
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_ASK_TIMEOUT_MS,
  SECURITY_AUDIT_EVENT_TYPES,
  TOOL_EFFECTS,
  assertPersistableApprovalRule,
  approvalCommandDigest,
  approvalInputDigest,
  createApprovalAuditRuntime,
  createApprovalRuleStore,
  createSecurityAuditStore,
  evaluateApprovalPolicy,
  matchesApprovalTarget,
  normalizeApprovalMatcher,
  /*
   * **预先批准的解析层必须转出，否则 `ToolSuiteConfig.preapproval` 是一格填不进去的配置。**
   *
   * 它是**唯一**造得出 `UnattendedPreapproval` 的地方（fail-closed：拒
   * `danger-full-access`、拒未知类别、拒 `delete.bulk`）。不转出的后果实测过——宿主
   * 那一侧压根构造不出这个值，于是收窄从不触发、`modeSource` 永远记成 `approval`，
   * 而 core 这边"接通了"的用例自己构造入参，一条都不会红。
   */
  parseUnattendedPreapproval,
  isPreapprovalAllowed,
  readEffectiveApprovalSettings,
  writeApprovalSettings,
} from './security/index.js';

/*
 * **可观测的折叠不从这里转出**，走 `@topos/core/observability` 这个窄入口。
 *
 * 两个理由，与 `./deploy` 当初的理由是同一条（见
 * `test/package/package-manifest.test.ts`）：本文件已经顶到 `max-lines` 的 500 行
 * 上限，加不进去；而更要紧的是那一半**零运行时依赖**——它只 import 类型与一张
 * 留痕码常量表，因此跑在 webview 里的桌面端可以直接引它，不必把整个运行时拖进去。
 */
