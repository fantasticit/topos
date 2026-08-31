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
export { BUILTIN_PROMPTS_DIR } from './prompts.js';
/*
 * 工作区的三个目录名。**从协议那一处再导出**，不另写字面量：装配层是宿主拿它们
 * 最顺手的地方（落用户上传、扫输出目录），而名字的家只有 `protocol/paths.ts`。
 */
export {
  DEFAULT_DRAFTS_DIRNAME,
  DEFAULT_OUTPUT_DIRNAME,
  DEFAULT_UPLOADS_DIRNAME,
} from '../protocol/paths.js';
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
  boundModelProfile,
  currentModelProfile,
  listModelProfiles,
  removeModelProfile,
  selectModelBinding,
  selectModelProfile,
  upsertModelProfile,
  type ListedModelProfile,
  type ModelBindingSlot,
  type ModelProfile,
  type ModelProfileDoc,
} from './model-profiles.js';
/**
 * **四次外发**（拿绑定查出来的那份凭据真的发一次）。
 *
 * 与它上面那份词汇表放在一起，理由是同一条：模型档案「三端共读同一份」，而两个组合根
 * 都要拿这份凭据把图发出去 / 取回来。写成两份的下场是同一件事两份实现然后漂移，
 * 且漂移只在某个端点的具体回包上现形。能力本身（工具、装不装的判据）住在
 * `@topos/plugin-image-understanding`、`@topos/plugin-image-generation` 与使用辅助模型的
 * 能力包都只接收端口，一个字节都不出网——core 交出去的就是它们要的那样东西。
 */
export {
  createImageDescriber,
  imageDescriberFor,
  type ImageDescribeCall,
  type ImageDescribeOptions,
} from './image-describe-port.js';
export { SUPPORTED_IMAGE_LABEL, imageMediaTypeOf } from './image-media.js';
export {
  imageGeneratorFor,
  type GeneratedImageBytes,
  type ImageGenerateCall,
  type ImageGenTransport,
} from './image-gen-port.js';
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
  EMPTY_SYSTEM_CONFIG,
  LEGACY_MODEL_BINDINGS,
  SYSTEM_CONFIG_KEY,
  SYSTEM_CONFIG_VERSION,
  readSystemConfig,
  registerWorkspaceEntry,
  removeWorkspaceEntry,
  workspaceEntryOf,
  writeSystemConfig,
  type SystemConfig,
  type WorkspaceEntry,
} from './system-config.js';
/*
 * **跨工作空间的产物总览搬去了 `@topos/plugin-artifact`**（`searchUserArtifacts`）：
 * 它遍历的是资料库，而 core 已经不认识"资料库"这个词。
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

export type { ToolExtension, ToolExtensionContext, ToolSuite, ToolSuiteConfig } from './tools.js';
export { createToolSuite } from './tools.js';

export type { Agent, AgentConfig, AgentRunOptions, ToolFinalizer } from './agent.js';
export { createAgent } from './agent.js';

/**
 * **派生运行的注册点**：`createAgent` 这一层唯一的扩展面。
 *
 * 它与工具贡献、拦截器两个口子的差别只有一条，而那一条决定了它必须单独存在——
 * **它在工具面装好之后、专家白名单裁剪之前求值一次**，因此一次安装可以同时交出
 * 工具与钩子，且两者出自同一个实例。work / subagent / team 三块要的正是这个点，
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
 * 一次运行的拦截器注册表（`topos-pluggable-core` D6）。
 *
 * **`createAgent` 从此不认识拦截器清单**：加一个能力块只需往这张表里注册，
 * 顺序由显式 `order` 回答，不再是 `start()` 里那个数组字面量的书写顺序。
 */
export type { RunInterceptor, RunInterceptorContext } from './interceptors.js';
export { attachRunInterceptors, registerRunInterceptor, runInterceptors } from './interceptors.js';

/**
 * 内核级插件的装配（D7）：**发现 → 授信 → 真的 import**。
 *
 * 转出的是这个装配函数本身，**不是它内部用的那些工厂**（`createNodePluginTrustStore`
 * 一类）——包外没有第二个装配点，因此也没有第二种「授信账本落在哪」的答案。
 */
export {
  bootKernelPlugins,
  applyKernelPluginRuntimeContexts,
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  installKernelPluginProcess,
  /**
   * 「盘上有什么、哪些批过」这一问。**不执行任何插件代码**，因此宿主可以在用户
   * 点头之前把机器事实摆到界面上——桌面那一屏的全部前提就是这一条。
   */
  revokeKernelPluginTrust,
  surveyKernelPlugins,
  type KernelPluginBootOptions,
  type KernelPluginBootResult,
  /** 插件 `activate(registry)` 收到的那一份。**写插件的人引的是这个类型**。 */
  type KernelPluginRegistry,
  /** 收集面。**只有组合根该拿它**——插件不该看得见自己之外还注册了什么。 */
  type KernelPluginRegistrar,
  type KernelPluginProcessContext,
  type KernelPluginSurvey,
  type KernelPluginSurveyEntry,
  /** 一次专家贡献，记在贡献它的那个包名下。**组合根拿它去叠链**。 */
  type KernelPluginExpertContribution,
  /** 一次命令贡献，同上。 */
  type KernelPluginCommandContribution,
  /** 一个提示词目录贡献，`origin` 已被注册面改写成贡献者。 */
  type KernelPluginPromptContribution,
  type KernelPluginToolContribution,
} from './kernel-plugins.js';
export type {
  KernelPluginDefinition,
  OwnedPluginCliCommand,
  OwnedPluginContribution,
  OwnedPluginControlMethod,
  PluginCapability,
  PluginCliCommand,
  PluginCliCommandContext,
  PluginCliProcess,
  PluginCliWorkspace,
  PluginCliServices,
  PluginCliIo,
  PluginControlContext,
  PluginControlMethod,
  PluginDiagnostic,
  PluginDiagnosticPresentation,
  PluginDiagnosticSnapshot,
  PluginEventPresentation,
  PluginDiagnosticSessionRef,
  PluginDiagnosticResource,
  PluginDiagnosticTarget,
  PluginDiagnosticArchiveRequest,
  PluginDiagnosticArchive,
  PluginDisposable,
  PluginProcessInstallation,
  PluginInstallation,
  PluginProcessContext,
  PluginProcessLifecycle,
  PluginRuntimeContext,
  PluginRuntimeContextContribution,
  PluginRuntimePatch,
  PluginRuntimeServices,
  PluginScopeContext,
  PluginScopedService,
  PluginServiceResolver,
  PluginScopeInstallation,
  PluginScopeLevel,
} from './plugin-contributions.js';
export { PLUGIN_SCOPE_LEVELS } from './plugin-contributions.js';
export { createKernelPluginScope } from './plugin-scopes.js';
export { orderPluginCapabilities } from './plugin-capabilities.js';
export { resolvePluginAssetOwner } from './plugin-asset-owner.js';
export { pluginSessionRelationOf } from './plugin-session-relation.js';
export type { PluginDerivedSession } from './plugin-contributions.js';
export type { PluginScopeOptions } from './plugin-scopes.js';
export { createKernelPluginScopeManager } from './plugin-scope-manager.js';
export type { PluginScopeManager } from './plugin-scope-manager.js';
export { activateKernelPluginDefinitions } from './plugin-activation-batch.js';
export type { PluginActivationFailure } from './plugin-activation-batch.js';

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
export { pluginPromptFlag } from './kernel-plugin-contrib.js';

/**
 * 「这些插件的提示词目录，被一个**在它们装上之前就已经打开**的工作区错过了。」
 *
 * **必须转出，理由与上面那一行一模一样**：桌面端要它（客户端进门第一件事
 * `workspace.list` 会把每个工作区都开一遍，而那发生在插件装配之前），而不转出的
 * 后果已经真实发生过——宿主照着先例又抄了一份影子。
 *
 * `undefined` 与 `[]` 在这里**不是同一件事**：`undefined` 表示一个工作区都没开过
 * （命令行首次装配），答案必须是"没有人错过"；`[]` 表示开着的那个一个目录都没带，
 * 那才是真的全错过。合成一个的后果是命令行每次启动都对着刚装好的插件说
 * "下次打开才生效"。
 */
export {
  promptDirectoriesMissedByOpenWorkspace,
  type MissedPromptDirectory,
  type OpenWorkspacePromptDirs,
  type PromptDirectoryContribution,
} from './kernel-plugin-contrib.js';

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
  type RejectedExpertPackage,
} from './expert-packages.js';

/**
 * 连清单都没读出来的那些。**类型转出去，工厂不转**：宿主要把它们摆进插件页
 * （看不见就修不动），而"去哪个目录扫、怎么算摘要"仍然只有组合根一个答案。
 */
export type { RejectedKernelPlugin } from '../node/kernel-plugins.js';
export {
  readSessionAssetSelection,
  writeSessionAssetSelection,
  parseAssetSelectionRef,
  type SessionAssetSelection,
} from './asset-selection.js';
