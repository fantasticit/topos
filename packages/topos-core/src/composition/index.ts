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
export { settleCleanup, type CleanupTask, type SettleCleanupOptions } from './cleanup.js';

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
export { BUILTIN_PROMPTS_DIR } from './prompts.js';
/** 用户上传目录是 core 的输入协议；插件自己的落点由各 owner 导出。 */
export { DEFAULT_UPLOADS_DIRNAME } from '../protocol/paths.js';
export {
  BUILTIN_ASSETS_DIR,
  BUILTIN_EXPERTS_DIR,
  createBuiltinExperts,
  createUserExperts,
  overlaySource,
} from './assets.js';
export {
  catalogOf,
  describeAsset,
  expertCatalogOf,
  type CatalogOptions,
  type CatalogSource,
} from './catalog.js';
export {
  EMPTY_MODEL_DOC,
  MAIN_MODEL_REQUIREMENTS,
  MODEL_MODALITIES,
  MODEL_PURPOSES,
  boundModelProfile,
  clearModelChannelSecret,
  currentModelProfile,
  isModelCompatible,
  listModelChannels,
  listModelProfiles,
  removeModelChannel,
  removeModelProfile,
  removeModelProfileWithImpact,
  resolvedModelProfile,
  selectModelBinding,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
  validateModelChannel,
  validateModelProfile,
  type ChannelRemovalImpact,
  type ChatModelDefaults,
  type EmbeddingModelDefaults,
  type CoreModelPurpose,
  type ListedModelChannel,
  type ListedModelProfile,
  type ModelBindingRequirements,
  type ModelBindingSlot,
  type ModelChannel,
  type ModelDefaults,
  type ModelModality,
  type ModelProfile,
  type ModelProfileDoc,
  type ModelPurpose,
  type ModelRemovalImpact,
  type ModelRequirement,
  type RerankModelDefaults,
  type ResolvedModelProfile,
  type UnclassifiedModelDefaults,
} from './model-profiles.js';
export type { ModelFactSource, ModelKnowledge } from './model-knowledge.js';
export {
  createEmbeddingProvider,
  createPromptCompletion,
  embeddingProviderFor,
  promptCompletionFor,
  type AuxiliaryModelTransportFactory,
  type AuxiliaryModelPortOptions,
  type EmbeddingCallPort,
} from './auxiliary-model-port.js';
export {
  ENDPOINT_PROTOCOLS,
  classifyFailure,
  createEndpointTransport,
  isEndpointProtocol,
  probeEndpointGeneration,
  type EndpointProbeResult,
  type EndpointProtocol,
  type EndpointTransportOptions,
} from './endpoint-transport.js';
export {
  EMPTY_SYSTEM_CONFIG,
  SYSTEM_CONFIG_KEY,
  SYSTEM_CONFIG_VERSION,
  mutateSystemConfig,
  readSystemConfig,
  registerWorkspaceEntry,
  removeWorkspaceEntry,
  visibleWorkspaceEntries,
  workspaceEntryOf,
  writeSystemConfig,
  type SystemConfig,
  type WorkspaceEntry,
} from './system-config.js';
/*
 * 跨工作空间的交付物总览归对应的插件 owner：它遍历的是插件自己的索引，core 不认识它。
 */

export type { PromptCapabilityConfig, PromptFlagName, PromptFlags } from './prompt-flags.js';
export { PROMPT_FLAG_NAMES, promptFlagsOf } from './prompt-flags.js';
/** 变量那一半，与标志逐条对应（闭集 + 唯一翻译处 + 重名当场拒绝）。 */
export type { PromptVarName, PromptVarSources, PromptVars } from './prompt-vars.js';
export { PROMPT_VAR_NAMES, promptVarsOf } from './prompt-vars.js';
export { assembleAgentPrompt } from './prompt-sections.js';

export type { ProcessConfig, ProcessContext } from './process.js';
export { createProcessContext } from './process.js';

export type { SessionEntry, WorkspaceConfig, WorkspaceContext } from './workspace.js';
export {
  defaultWorkspaceRoot,
  listSessionEntries,
  listSessionIds,
  listWorkspaceIds,
  openWorkspaceContext,
} from './workspace.js';

export type { SessionConfig, SessionContext } from './session.js';
export { openSessionContext } from './session.js';

export type { RunConfig, RunContext, RunTelemetry } from './run.js';
export { beginRun } from './run.js';

export type {
  ExpertWhitelistVocabulary,
  ToolExtension,
  ToolExtensionContext,
  ToolSuite,
  ToolSuiteConfig,
  ToolSuiteScope,
} from './tools.js';
export { createToolSuite, expertWhitelistNamesOf } from './tools.js';
export type { WorkspaceWriteObserver } from './workspace-write-observer.js';

export type { Agent, AgentConfig, AgentRunOptions, ToolFinalizer } from './agent.js';
export { createAgent } from './agent.js';

/** 不带模型的工具运行时：平台循环之外的调用方执行工具面上的一件工具，走同一条分发与审批。 */
export type { ToolRuntime, ToolRuntimeCallOptions, ToolRuntimeConfig } from './tool-runtime.js';
export { createToolRuntime, toolRuntimeRefusal } from './tool-runtime.js';

/** 延迟加载能力（`openspec/changes/topos-deferred-capabilities`）：组是纯数据，由组合根汇总后递入。 */
export type {
  ActiveDeferredGroup,
  DeferredGroupFallback,
  DeferredGroupRejection,
  DeferredToolGroup,
} from './deferred-tools.js';
export { LOAD_CAPABILITY_TOOL_NAME } from './deferred-tools.js';
export { deferredCapabilityIndexOf } from './deferred-prompt.js';

/**
 * **派生运行的注册点**：`createAgent` 这一层唯一的扩展面。
 *
 * 它与工具贡献、拦截器两个口子的差别只有一条，而那一条决定了它必须单独存在——
 * **它在工具面装好之后、专家白名单裁剪之前求值一次**，因此一次安装可以同时交出
 * 工具与钩子，且两者出自同一个实例。若干插件要的正是这个点，
 * 论证写在 `agent-extensions.ts` 的文件头（那个"环"其实不是环）。
 */
export type {
  AgentExtension,
  AgentExtensionContext,
  AgentInstallation,
  InstalledAgentExtensions,
} from './agent-extensions.js';
export { installAgentExtensions } from './agent-extensions.js';

/**
 * **派生运行的投影口**：派生配置里别人家的键与标志，由它们的主人在被派生时自己裁
 * （论证在 `derived-run.ts` 的文件头）。
 */
export type { DerivedRun, DerivedRunProjector, DerivedRunView } from './derived-run.js';
export { DerivedRunProjectionError, projectDerivedRunConfig } from './derived-run.js';

/**
 * 一次运行的拦截器注册表（`topos-pluggable-core` D6）。
 *
 * **`createAgent` 从此不认识拦截器清单**：加一个能力块只需往这张表里注册，
 * 顺序由显式 `order` 回答，不再是 `start()` 里那个数组字面量的书写顺序。
 */
export type { RunInterceptor, RunInterceptorContext } from './interceptors.js';
/*
 * **这一行既是导出，也是注册**：语言提醒那条拦截器在模块加载时登记自己，没人 import
 * 就等于没装。（`session/index.ts` 那一侧相反——投影器的注册不在那行导出上，
 * 在 `model-visible.ts` 里，那里写着为什么。别把这两处当成同一个理由。）
 */
export { attachLanguageReminder } from './language-reminder.js';
export {
  RUN_INTERCEPTOR_ORDERS,
  attachRunInterceptors,
  registerRunInterceptor,
  runInterceptors,
} from './interceptors.js';

/**
 * 插件的提示词标志：`plugin.` + 净化过的插件 id。
 *
 * **必须转出去，而且必须只有这一份。** 两个组合根都要算它（把它并进
 * `promptContext.flags`），而插件作者要亲手把同一个字符串写进自己节的 `when:`、
 * 把它的后半段写进节 id 的前缀。
 *
 * 不转出的后果**已经真实发生过一次**：两个组合根各抄了一份影子实现，而净化规则
 * 在同一轮里被改动（`@acme/thing` 由 `_acme_thing` 改成 `acme_thing`，因为节 id 的
 * 正则不许下划线开头）——两份影子当场与真身分叉，算出来的标志与提示词节实际要求的
 * 对不上，**而没有任何一处会红**。这一行转出就是那次事故的补丁。
 */
export { pluginPromptFlag } from './plugin-prompt-flag.js';

/**
 * 把插件贡献的专家叠进那条链。
 *
 * **必须转出去**：叠加发生在两个组合根里（命令行与桌面各一处），而叠加的顺序与
 * 撞车的处置是一条裁决，不是两个宿主各自的口味。各拼一遍的后果是同一个插件在
 * 两个宿主上排位不同——而两边都不会报错。
 */
export { expertsWithPlugins } from './plugin-experts.js';

/**
 * 已装起来的包 → 它带来的专家包（`topos-expert-market` 第 4、5 步）。
 *
 * **必须转出去**：调用点在两个组合根（它们手里才有"这一轮装起来了哪些包"），
 * 而"去哪儿找清单、名册怎么算、坏一个怎么办"是一条裁决，不是两个宿主各自的口味。
 */
export {
  collectExpertPackages,
  expertDefinitionsOf,
  type CollectExpertPackagesOptions,
  type ExpertPackageCollection,
  type LoadedExpertPackage,
  type PackagedExpertContribution,
  type RejectedExpertPackage,
} from './expert-packages.js';
