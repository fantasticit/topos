export * from './connection.js';
import type { PluginSessionInitializationAccess } from './session-initialization.js';
export * from './session-initialization.js';
import type { PluginUserProfileAccess } from './user-profile.js';
export * from './user-profile.js';
export { controlContribution, type PluginControlContribution } from './control-contribution.js';
import type { PluginModelCallAccess } from './model-call-access.js';
export * from './model-call-access.js';
import type { PluginModelProfileAccess } from './model-binding-access.js';
import type { PluginDiagnosticContribution } from './safe-diagnostics.js';
export type {
  PluginSafeDiagnosticContribution,
  PluginDiagnosticContext,
  PluginDiagnosticResult,
  PluginDiagnosticContribution,
  PluginDiagnosticCollectionContext,
  PluginSafeDiagnosticEntry,
  PluginComponentVersion,
  PluginLicenseEntry,
} from './safe-diagnostics.js';
import type { PluginSessionPresentation, ToposPluginManifest } from '@topos/plugin-contract';
import {
  type AgentRequest,
  type ApprovalDecision,
  type InputOutcome,
  type LoadedExpertPackage,
  type ProcessContext,
  type SessionContext,
  type SandboxMode,
  type UnattendedPreapproval,
  type WorkspaceContext,
} from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';
import type { ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import type { PluginDiagnosticsAccess } from './diagnostics-access.js';
import type { PluginDataScopeHandle } from './data-scope.js';
import type { PluginExtensionSlotAccess } from './extension-slot-access.js';
import type { PluginCliSessionHost } from './cli-session.js';
import type { PluginProcessAccess } from './process-supervisor.js';
import type { PluginPeerAccess } from './peer-access.js';
import type { PlatformTerminalAccess } from './input-terminals.js';

export type {
  AgentRequest,
  ApprovalDecision,
  InputOutcome,
  InputRequest,
  InputResponder,
  Tool,
  ToolExtension,
} from '@topos/core';
export { resolveWithinWorkspace, userDataDocKey, userDocKey } from '@topos/core';
/**
 * 插件事件类型的唯一生成出口与插件键（G1 / U1）。插件经本包取用，不各自拼
 * `plugin.<pluginKey>.<local>`——拼错的类型在平台眼里就不再是插件事件。
 */
export { parsePluginEventType, pluginEventType, pluginKeyOf } from '@topos/plugin-contract';
export type { ParsedPluginEventType, PluginEventType } from '@topos/plugin-contract';
export * from './input-outcome.js';
export * from './extension-slot-access.js';
export * from './data-scope.js';
export * from './session-presenter.js';
export * from './session-input.js';
export * from './summon-provider.js';
export * from './run-contribution.js';
export * from './cli-session.js';
export * from './process-supervisor.js';
export * from './process-tasks.js';
export * from './scoped-documents.js';
export * from './user-runtime.js';
export * from './peer-access.js';
export * from './process-capability-provider.js';
export * from './model-binding-access.js';
export * from './owner-bound-model-tool.js';
export * from './topic-contribution.js';
export type {
  PluginDiagnosticsAccess,
  PluginDiagnosticsSessionIndex,
} from './diagnostics-access.js';

export type PluginScopeKind = 'process' | 'workspace' | 'session' | 'run';

export interface PluginIdentity {
  readonly id: string;
  readonly version: string;
  readonly generation: number;
}

export interface PluginScopeIdentity {
  readonly kind: PluginScopeKind;
  readonly id: string;
  readonly epoch: number;
}

export interface RegistrationHandle {
  readonly plugin: PluginIdentity;
  readonly scope: PluginScopeIdentity;
  readonly contributionKind: string;
  readonly contributionId: string;
  revoke(): void | Promise<void>;
}

export interface PluginRegistrar {
  readonly plugin: PluginIdentity;
  readonly manifest: ToposPluginManifest;
  register(
    contributionKind: string,
    contributionId: string,
    value: unknown,
    revoke?: () => void | Promise<void>,
  ): RegistrationHandle;
}

export interface ToposPluginModule {
  activate(registrar: PluginRegistrar): void | Promise<void>;
}

export interface PluginMigrationInput {
  /** source id → 只含 manifest 已声明 selector 的只读值。 */
  readonly sources: Readonly<Record<string, unknown>>;
}

export interface PluginMigrationTarget {
  readonly locator: string;
  readonly selector: string;
}

export interface PluginMigrationWrite {
  readonly target: PluginMigrationTarget;
  readonly value: unknown;
}

export interface PluginMigrationSecretWrite {
  readonly declaredSlotId: string;
  readonly value: string;
}

export interface PluginMigrationCleanup {
  readonly sourceId: string;
  readonly selector: string;
}

export interface PluginMigrationPlan {
  readonly writes: readonly PluginMigrationWrite[];
  readonly secretWrites: readonly PluginMigrationSecretWrite[];
  readonly cleanup: readonly PluginMigrationCleanup[];
}

/** 与行为模块分离；平台只向它提供 manifest 声明过的旧数据分段。 */
export interface ToposPluginMigrationModule {
  migrate(input: PluginMigrationInput): PluginMigrationPlan | Promise<PluginMigrationPlan>;
}

export interface ToolExtensionContribution {
  readonly toolExtension: ToolExtension;
}

export interface AgentExtensionContribution {
  readonly agentExtension: AgentExtension;
}

export interface RunInterceptorContribution {
  readonly runInterceptor: RunInterceptor;
}

export interface PluginPromptContext {
  readonly workspace: WorkspaceContext;
}

export interface PluginPromptContribution {
  readonly dir: string;
  /** 本贡献会在运行附件中按本轮事实赋值的提示词标志；目录装配先将它们声明为 false。 */
  readonly flagNames?: readonly string[] | undefined;
  readonly vars?:
    | ((
        context: PluginPromptContext,
      ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>)
    | undefined;
}

export function promptContribution(
  contribution: PluginPromptContribution,
): PluginPromptContribution {
  const flagNames = contribution.flagNames;
  return Object.freeze({
    ...contribution,
    ...(Array.isArray(flagNames) ? { flagNames: Object.freeze([...flagNames]) } : {}),
  });
}

/** 插件把专家包投影成面向客户端的附加字段；平台只合并字段，不解释字段语义。 */
export interface PluginExpertPackageProjectionContribution {
  project(
    expertPackage: LoadedExpertPackage,
  ): Readonly<Record<string, unknown>> | Promise<Readonly<Record<string, unknown>>>;
}

export function expertPackageProjectionContribution(
  contribution: PluginExpertPackageProjectionContribution,
): PluginExpertPackageProjectionContribution {
  return Object.freeze(contribution);
}

/** 插件拥有的旧专家包清单迁移；平台只负责在 core 严格解析前串行调用。 */
export interface PluginExpertPackageMigrationContribution {
  migrate(source: string, text: string): string | Promise<string>;
}

export function expertPackageMigrationContribution(
  contribution: PluginExpertPackageMigrationContribution,
): PluginExpertPackageMigrationContribution {
  return Object.freeze(contribution);
}

export interface PluginSessionProjectionContext {
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly extensionSlots: PluginExtensionSlotAccess;
  readonly session: {
    readonly sessionId: string;
    readonly workspaceId: string;
  };
}

/** 插件只投影通用会话展示字段；标识、相位、运行与日志事实仍由平台拥有。 */
export interface PluginSessionProjectionContribution {
  project(
    context: PluginSessionProjectionContext,
  ): PluginSessionPresentation | undefined | Promise<PluginSessionPresentation | undefined>;
}

export function sessionProjectionContribution(
  contribution: PluginSessionProjectionContribution,
): PluginSessionProjectionContribution {
  return Object.freeze(contribution);
}

export interface PluginSessionPolicy {
  readonly sandboxMode: SandboxMode;
  readonly modelProfileId?: string | undefined;
}

export interface PluginSessionPolicyContext {
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly session: {
    readonly sessionId: string;
    readonly workspaceId?: string | undefined;
  };
  readonly requested: PluginSessionPolicy;
}

export interface PluginSessionPolicyContribution {
  resolve(
    context: PluginSessionPolicyContext,
  ): PluginSessionPolicy | undefined | Promise<PluginSessionPolicy | undefined>;
}

export function sessionPolicyContribution(
  contribution: PluginSessionPolicyContribution,
): PluginSessionPolicyContribution {
  return Object.freeze(contribution);
}

export interface PluginExternalInputContribution {
  readonly order: number;
  transform(context: SessionContext, text: string): string | Promise<string>;
}

export function externalInputContribution(
  contribution: PluginExternalInputContribution,
): PluginExternalInputContribution {
  return Object.freeze(contribution);
}

export interface PluginAppActionContext {
  readonly workspace: WorkspaceContext;
}

export interface PluginProcessAppActionContext {
  readonly home: string;
}

export interface PluginAppActionContribution {
  readonly commands?: readonly unknown[] | undefined;
  readonly reservedCommandNames?:
    | ((context: PluginAppActionContext) => readonly string[] | Promise<readonly string[]>)
    | undefined;
  readonly reservedProcessCommandNames?:
    | ((context: PluginProcessAppActionContext) => readonly string[] | Promise<readonly string[]>)
    | undefined;
}

export function appActionContribution(
  contribution: PluginAppActionContribution,
): PluginAppActionContribution {
  return Object.freeze(contribution);
}

export function diagnosticContribution(
  contribution: PluginDiagnosticContribution,
): PluginDiagnosticContribution {
  return Object.freeze(contribution);
}

export interface PluginCliCommandIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/** CLI 组合根交给插件命令的一次调用上下文；不含任何具体插件字段。 */
export interface PluginCliCommandContext {
  readonly argv: readonly string[];
  readonly io: PluginCliCommandIo;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  readonly now: () => number;
  readonly isProcessAlive: (pid: number) => boolean;
  /** CLI 组合根按 exact owner 与本次 invocation scope 签发；缺省没有任何 executable grant。 */
  readonly processes?: PluginProcessAccess | undefined;
  /** 插件持续会话按 exact owner 绑定；每轮工作目录产生独立、可回收的 run scope。 */
  readonly processRuns?: import('./process-supervisor.js').PluginProcessRunAttachmentProvider;
  readonly isTty?: boolean | undefined;
  readonly readStdin?: (() => Promise<string>) | undefined;
  readonly readSecret?: ((label: string) => Promise<string>) | undefined;
  /** 由 CLI 组合根提供的通用持续会话呈现器；插件只实现会话，不拥有终端 UI。 */
  readonly sessionHost?: PluginCliSessionHost | undefined;
  /** 命令所属插件代开始排空时中止；语义同 `PluginControlContext.signal`。 */
  readonly signal?: AbortSignal | undefined;
  /** 按命令所属插件 generation 签发的插件间 control 调用端口；授权同 `PluginControlContext.peers`。 */
  readonly peers?: PluginPeerAccess | undefined;
  /** CLI 组合根按当前用户签发的工作区只读端口；命令结束后由组合根回收其打开的上下文。 */
  readonly workspace?: PluginWorkspaceReader | undefined;
}

export interface PluginCliCommandContribution {
  execute(context: PluginCliCommandContext): number | Promise<number>;
}

export function cliCommandContribution(
  contribution: PluginCliCommandContribution,
): PluginCliCommandContribution {
  return Object.freeze(contribution);
}

export const PLUGIN_EXTENSION_SLOTS_CONFIG_KEY = 'topos.platform.extension-slots';
export const PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY = 'topos.platform.client-appearance';
export const PLUGIN_CATALOG_CHANGE_CONFIG_KEY = 'topos.platform.catalog-change';

export interface PluginCatalogChangeAccess {
  /** 旧插件可无参调用；宿主必须提供稳定的通用缺省主题。 */
  emit(topic?: string): void;
}

export function pluginCatalogChangeAccess(config: {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}): PluginCatalogChangeAccess | undefined {
  return config.extensions?.[PLUGIN_CATALOG_CHANGE_CONFIG_KEY] as
    PluginCatalogChangeAccess | undefined;
}

/**
 * 桌面/网页客户端全局外观的稳定平台能力。它不属于任何插件：插件可以在宿主提供时
 * 读写外观偏好并请求客户端刷新；无客户端的宿主不注入，消费者必须明确降级。
 */
export interface PluginClientAppearanceAccess {
  read(): Readonly<Record<string, unknown>>;
  write(patch: Readonly<Record<string, unknown>>): void;
  changed(): void;
}

export interface PluginBackgroundServiceContext {
  readonly processTasks?: import('./process-tasks.js').PluginProcessTaskAccess | undefined;
  readonly home: string;
  /** 组合根给定的进程环境，`PATH` 可能在就绪后被回填；插件不得回退读取全局 process.env。 */
  readonly environment?: Readonly<Record<string, string | undefined>> | undefined;
  /** 同信任级 Node 插件在进程生命周期内使用的通用平台上下文。 */
  readonly runtime?: ProcessContext | undefined;
  readonly userId?: string | undefined;
  readonly sessions?: PluginSessionAccess | undefined;
  readonly models?: PluginModelProfileAccess | undefined;
  readonly workspace?: PluginWorkspaceAccess | undefined;
  readonly extensionSlots?: PluginExtensionSlotAccess | undefined;
  readonly agent?: PluginAgentAccess | undefined;
  readonly clientAppearance?: PluginClientAppearanceAccess | undefined;
  /** 按本插件 generation 签发的插件间 control 调用端口；授权同 `PluginControlContext.peers`，宿主不提供时缺省。 */
  readonly peers?: PluginPeerAccess | undefined;
  /** 当前插件独占的长进程作用域；停用、重载或宿主收场时由平台兜底回收。 */
  readonly processes?: import('./process-supervisor.js').PluginProcessAccess | undefined;
}

export interface PluginBackgroundServiceHandle {
  /** 通用退出检查与冻结；缺席时宿主不得假定后台服务可安全退出。 */
  readonly lifecycle?: import('./background-lifecycle.js').BackgroundLifecycleParticipant;
  /** 客户端连接期间的可选占用；返回幂等释放函数。 */
  retain?(): () => void;
  close(): void | Promise<void>;
}

export interface PluginBackgroundServiceContribution {
  start(
    context: PluginBackgroundServiceContext,
  ): PluginBackgroundServiceHandle | Promise<PluginBackgroundServiceHandle>;
}

/**
 * 插件控制面访问工作区的稳定平台端口。
 *
 * 插件决定自己目录的语义；平台只负责把工作区标识解析成根目录，并守住单文件变更的
 * 路径、符号链接与确认边界。这个端口不包含任何具体插件的目录名或方法名。
 */
export interface PluginWorkspaceAccess {
  /** 当前用户可见的工作区；插件只消费稳定标识与展示名称。 */
  list?(): Promise<readonly { readonly id: string; readonly name: string }[]>;
  rootOf(workspaceId: string): Promise<string>;
  /** 迁移期 Node 插件可读取宿主已打开的工作区；所有权与生命周期仍归宿主。 */
  contextOf?(workspaceId: string): Promise<WorkspaceContext>;
  saveFile?(
    workspaceId: string,
    name: string,
    contentBase64: string,
  ): Promise<{ readonly path: string; readonly bytes: number }>;
  deleteFile(
    workspaceId: string,
    directory: string,
    path: string,
    confirmed: unknown,
  ): Promise<void>;
  renameFile(workspaceId: string, directory: string, path: string, name: string): Promise<string>;
}

/**
 * 命令行宿主交给插件命令的工作区只读端口：与控制面 `PluginWorkspaceAccess` 的读取三项同构
 * （`list` 只给当前用户可见的工作区，`rootOf` / `contextOf` 按标识解析）。写文件、改名这类
 * 变更面不在其内。它不含任何具体插件的目录名或方法名。
 */
export type PluginWorkspaceReader = Pick<PluginWorkspaceAccess, 'list' | 'rootOf' | 'contextOf'>;

export interface PluginSessionAccess {
  /** 核对当前用户工作区内尚未归档的会话，包含落盘历史。 */
  exists?(workspaceId: string, sessionId: string): Promise<boolean>;
  list(
    workspaceId: string,
  ): Promise<readonly { readonly sessionId: string; readonly workspaceId: string }[]>;
  create(sessionId: string, workspaceId: string): Promise<void>;
  phase(sessionId: string): 'idle' | 'running' | 'queued' | 'needs-input' | 'error' | undefined;
}

export type PluginRequestAnswer =
  | {
      readonly type: 'permission';
      readonly decision: ApprovalDecision;
      readonly candidateId?: string;
      readonly approvalScope?: 'workspace';
    }
  | {
      readonly type: 'input';
      readonly outcome: InputOutcome;
      readonly value?: string;
      readonly choiceId?: string;
    };

export interface PluginAgentSession {
  /** 包含提交准备、派发与排队，缺席时不能推定为空。 */
  readonly hasPendingInput?: boolean;
  readonly workspaceId: string;
  readonly phase: 'idle' | 'running' | 'queued' | 'needs-input' | 'error';
  readonly activeInputId?: string | undefined;
}

export interface PluginAgentEnvelope {
  readonly stopped?: boolean;
  readonly type: string;
  readonly sessionId?: string | undefined;
  readonly phase?: string | undefined;
  readonly reason?: string | undefined;
}

/** 后台插件驱动普通 agent 会话所需的领域无关端口。 */
export interface PluginAgentAccess
  extends PlatformTerminalAccess, PluginSessionInitializationAccess {
  session(sessionId: string): PluginAgentSession | undefined;
  createSession(sessionId: string, workspaceId: string): Promise<void>;
  submit(input: {
    readonly sessionId: string;
    readonly text: string;
    readonly sandboxMode: SandboxMode;
    readonly modelProfileId?: string | undefined;
    readonly preapproval?: UnattendedPreapproval | undefined;
    readonly inputId?: string | undefined;
  }): Promise<unknown>;
  selectSummon(workspaceId: string, sessionId: string, summon: SummonRef): Promise<void>;
  readInputOutcome(
    workspaceId: string,
    sessionId: string,
    inputId: string,
  ): Promise<import('./input-outcome.js').PlatformInputOutcome>;
  listPending(
    sessionId: string,
  ): readonly { readonly id: string; readonly request: AgentRequest }[];
  pending(
    id: string,
  ):
    { readonly id: string; readonly sessionId: string; readonly request: AgentRequest } | undefined;
  answer(sessionId: string, id: string, answer: PluginRequestAnswer): boolean;
  cancel(sessionId: string): void;
  subscribe(listener: (envelope: PluginAgentEnvelope) => void): () => void;
}

/** 插件查询平台能力当前是否可用；能力标识由调用插件自己拥有。 */
export interface PluginCapabilityAccess {
  isEnabled(id: string): Promise<boolean>;
  /** 与开关偏好不同：缺席、加载失败或不可运行的能力均返回 false。 */
  isAvailable?(id: string): Promise<boolean>;
}

/** 插件读取当前进程已经通过授信与校验的专家包；加载与生命周期仍归组合根。 */
export interface PluginExpertPackageAccess {
  list(): Promise<readonly LoadedExpertPackage[]>;
}

/** 受信 Node 插件请求宿主在系统文件管理器中打开或选中一个权威路径。 */
export interface PluginNativeRevealAccess {
  reveal(path: string, select: boolean): Promise<void>;
}

/** 受信 Node 插件把 HTML 交给宿主的短期、隔离预览面。 */
export interface PluginHtmlPreviewAccess {
  grant(html: string): string;
}

export interface PluginControlContext {
  readonly network?: import('./network.js').PluginNetworkAccess | undefined;
  readonly secrets?: import('./network.js').PluginSecretAccess | undefined;
  /** 宿主认证用户的只读公开资料；未提供时省略称呼。 */
  readonly userProfile?: PluginUserProfileAccess | undefined;
  readonly completePrompt?:
    ((slot: string, prompt: string, signal?: AbortSignal) => Promise<string>) | undefined;
  readonly processTasks?: import('./process-tasks.js').PluginProcessTaskAccess | undefined;
  readonly modelCalls?: PluginModelCallAccess | undefined;
  /** 仅由插件间调用执行体注入的来源身份，不从控制方法参数读取。 */
  readonly peerCaller?: PluginIdentity | undefined;
  readonly home: string;
  readonly pid?: number | undefined;
  readonly environment?: Readonly<Record<string, string | undefined>> | undefined;
  readonly workspaceId?: string | undefined;
  /** 同信任级 Node 插件管理自身 DocStore/BlobStore 命名空间所需的通用运行时。 */
  readonly runtime?: ProcessContext | undefined;
  readonly userId?: string | undefined;
  readonly sessions?: PluginSessionAccess | undefined;
  readonly models?: PluginModelProfileAccess | undefined;
  readonly capabilities?: PluginCapabilityAccess | undefined;
  readonly clientAppearance?: PluginClientAppearanceAccess | undefined;
  readonly workspace?: PluginWorkspaceAccess | undefined;
  readonly expertPackages?: PluginExpertPackageAccess | undefined;
  readonly agent?: PluginAgentAccess | undefined;
  readonly diagnostics?: PluginDiagnosticsAccess | undefined;
  readonly extensionSlots?: PluginExtensionSlotAccess | undefined;
  readonly nativeReveal?: PluginNativeRevealAccess | undefined;
  readonly htmlPreview?: PluginHtmlPreviewAccess | undefined;
  /** 贡献显式申请后，宿主注入与 owner lifecycle 同代的用户作用域句柄。 */
  readonly userScope?: PluginDataScopeHandle | undefined;
  /**
   * 本次调用所属插件代开始排空时中止。中止后才兑现的结果不会回传，宿主改报「结果未知」；
   * 变更类方法应在提交前检查它。
   */
  readonly signal?: AbortSignal | undefined;
  /** 按调用方 generation 签发的插件间 control 调用端口；宿主不提供时为缺省。 */
  readonly peers?: PluginPeerAccess | undefined;
}

/** 向平台发布一份只读、可跨插件界面消费的目录。 */
export interface PluginCatalogContribution {
  readonly api: 'topos.platform-catalog.v1';
  read(context: PluginControlContext): Promise<unknown>;
}

export function catalogContribution(
  contribution: Omit<PluginCatalogContribution, 'api'>,
): PluginCatalogContribution {
  return Object.freeze({ api: 'topos.platform-catalog.v1', ...contribution });
}

export interface PluginPlatformHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

export function pluginExtensionSlotAccessOf(
  config: PluginPlatformHostConfig,
): PluginExtensionSlotAccess | undefined {
  return config.extensions?.[PLUGIN_EXTENSION_SLOTS_CONFIG_KEY] as
    PluginExtensionSlotAccess | undefined;
}

export function pluginClientAppearanceAccessOf(
  config: PluginPlatformHostConfig,
): PluginClientAppearanceAccess | undefined {
  return config.extensions?.[PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY] as
    PluginClientAppearanceAccess | undefined;
}

export function toolExtensionContribution(toolExtension: ToolExtension): ToolExtensionContribution {
  return Object.freeze({ toolExtension });
}

export function agentExtensionContribution(
  agentExtension: AgentExtension,
): AgentExtensionContribution {
  return Object.freeze({ agentExtension });
}

export function runInterceptorContribution(
  runInterceptor: RunInterceptor,
): RunInterceptorContribution {
  return Object.freeze({ runInterceptor });
}

export function backgroundServiceContribution(
  start: PluginBackgroundServiceContribution['start'],
): PluginBackgroundServiceContribution {
  return Object.freeze({ start });
}

export * from './preview-provider.js';
export * from './storage-maintenance.js';

export type { BackgroundLifecycleParticipant } from './background-lifecycle.js';

export * from './network.js';
