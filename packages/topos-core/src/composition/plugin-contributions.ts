import type { AgentEvent } from '../protocol/events.js';
import type { CountMap, SessionRecords } from '../observability/types.js';
import type { PermissionRequest } from '../protocol/requests.js';
import type { SummonRef } from '../protocol/summon.js';
import type { LoadedExpertPackage } from './expert-packages.js';
import type { ExpertSource } from '../expert/types.js';
import type { KernelPluginManifest, PluginId } from '../plugin/types.js';
import type { HealthVerdict } from '../health/index.js';
import type { AgentConfig } from './agent.js';
import type { AuxiliaryModelTransportFactory } from './auxiliary-model-port.js';
import type { AgentExtension } from './agent-extensions.js';
import type { ModelBindingSlot, ModelProfileDoc } from './model-profiles.js';
import type { ProcessContext } from './process.js';
import type { RunContext } from './run.js';
import type { SessionContext } from './session.js';
import type { ToolExtension } from './tools.js';
import type { WorkspaceContext } from './workspace.js';

export const PLUGIN_SCOPE_LEVELS = ['process', 'workspace', 'session', 'run'] as const;
export type PluginScopeLevel = (typeof PLUGIN_SCOPE_LEVELS)[number];

export interface PluginDerivedSession {
  readonly marker: string;
  readonly attribution: 'invocation' | 'parent';
}

export interface PluginCapability {
  readonly id: string;
  /** 此提供方拥有的开放资产种类；用于历史选择的只读归属解析。 */
  readonly assetKinds?: readonly string[];
  /** 选择资产时调用的插件局部控制方法；校验与留痕仍由提供方拥有。 */
  readonly assetSelectionMethod?: string;
  readonly expertOptionalTools?: readonly string[];
  readonly derivedSessions?: readonly PluginDerivedSession[];
  readonly label?: string;
  readonly description?: string;
  readonly envKey?: string;
  /** 插件自行解释的环境配置；宿主只用于帮助展示，不推断其语义。 */
  readonly environment?: readonly {
    readonly key: string;
    readonly description: string;
    readonly notes?: readonly string[];
  }[];
  readonly requires: readonly string[];
  readonly pinned?: string | undefined;
  readonly models?: readonly ModelBindingSlot[] | undefined;
}

export interface PluginControlContext {
  readonly process: ProcessContext;
  readonly adapters: Readonly<Record<string, unknown>>;
}

export interface PluginControlMethod {
  /** 只读目录组；组合根仅通过通用目录查询调用显式声明的方法。 */
  readonly catalog?: string;
  /** 插件内局部名；注册面会补成 `<pluginId>.<name>`。 */
  readonly name: string;
  run(
    context: PluginControlContext,
    params: Readonly<Record<string, unknown>>,
  ): unknown | Promise<unknown>;
}

export interface PluginCliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface PluginCliCommandContext {
  /** 顶层命令名之后的参数，原样交给插件自行解析。 */
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly homedir?: string | undefined;
  readonly io: PluginCliIo;
  readonly services: PluginCliServices;
}

/** CLI 组合根向插件提供的一次性进程作用域；插件不得自行具体化存储与路径接缝。 */
export interface PluginCliProcess {
  readonly process: ProcessContext;
  readonly userId: string;
  readonly home: string;
  dispose(): void;
}

export interface PluginCliWorkspace extends PluginCliProcess {
  readonly workspace: WorkspaceContext;
}

/** 领域无关的 CLI Adapter Seam。 */
export interface PluginCliServices {
  openProcess(): Promise<PluginCliProcess>;
  openWorkspace?(options: { readonly createIfMissing: boolean }): Promise<PluginCliWorkspace>;
  readStdin?(): Promise<string>;
  readSecret?(label: string): Promise<string>;
  readonly isTty?: boolean;
  now(): number;
  daemonHealth(): HealthVerdict;
}

export interface PluginCliCommand {
  readonly name: string;
  readonly summary: string;
  /** 结构化帮助；命令参数不含 topos 与顶层命令名，排版由宿主统一负责。 */
  readonly help?: readonly (
    | { readonly kind: 'command'; readonly args: string; readonly description: string }
    | { readonly kind: 'option'; readonly syntax: string; readonly description: string }
    | { readonly kind: 'note'; readonly text: string }
  )[];
  /** 兼容旧插件的预排版帮助；新插件使用 help，help 非空时优先。 */
  readonly usage?: readonly string[] | undefined;
  run(context: PluginCliCommandContext): number | Promise<number>;
}

export interface PluginProcessContext {
  readonly process: ProcessContext;
  readonly adapters: Readonly<Record<string, unknown>>;
}

export interface PluginDisposable {
  dispose(): void | Promise<void>;
}

export interface PluginProcessInstallation extends PluginDisposable {
  blockPlugins(owners: readonly string[]): void;
  revokePlugins(owners: readonly string[]): Promise<void>;
}

export type PluginInstallation = void | (() => void | Promise<void>) | PluginDisposable;

/** 管理基础设施随进程驻留；能力关闭不卸载。后台业务须检查 adapters.enabled，正式撤权才回收。 */
export interface PluginProcessLifecycle {
  readonly id: string;
  install(context: PluginProcessContext): PluginInstallation | Promise<PluginInstallation>;
}

export interface PluginDiagnosticSessionRef {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly viaRecord?: boolean;
}

export interface PluginDiagnosticResource {
  readonly resourceId: string;
  readonly label: string;
  readonly detail?: string;
  readonly sessionRefs?: readonly PluginDiagnosticSessionRef[];
}

export interface PluginDiagnosticTarget extends PluginDiagnosticResource {
  readonly owner: PluginId;
}

export interface PluginDiagnosticArchiveRequest {
  readonly resourceIds?: readonly string[] | undefined;
  readonly sessions: readonly PluginDiagnosticSessionRef[];
}

export interface PluginDiagnosticArchive {
  readonly data: unknown;
  readonly resourceCount: number;
  readonly sessionRefs?: readonly PluginDiagnosticSessionRef[];
  readonly missingResourceIds?: readonly string[];
}

/** 插件拥有诊断措辞；宿主只渲染纯数据，不解释领域载荷。 */
export interface PluginDiagnosticPresentation {
  readonly label: string;
  readonly summary: string;
  readonly detail?: string;
}

/** 原始事实保留给归档与机器消费者，presentation 是唯一面向用户的呈现入口。 */
export interface PluginDiagnosticSnapshot {
  readonly presentation?: PluginDiagnosticPresentation;
  readonly [key: string]: unknown;
}

export interface PluginDiagnostic {
  readonly id: string;
  statistics?(records: SessionRecords): Readonly<Record<string, CountMap>>;
  /** 仅贡献统计或归档时不声明 collect，不生成伪诊断项。 */
  // 旧插件可返回任意事实；新作者可用 PluginDiagnosticSnapshot 声明可呈现结果。
  collect?(context: PluginProcessContext): unknown | Promise<unknown>;
  targets?(
    context: PluginProcessContext,
    sessions: readonly PluginDiagnosticSessionRef[],
  ): readonly PluginDiagnosticResource[] | Promise<readonly PluginDiagnosticResource[]>;
  archive?(
    context: PluginProcessContext,
    request: PluginDiagnosticArchiveRequest,
  ): PluginDiagnosticArchive | Promise<PluginDiagnosticArchive>;
}

export type PluginScopeContext = ProcessContext | WorkspaceContext | SessionContext | RunContext;

/** 随所属作用域驻留；能力关闭保留管理服务，撤权、安装失败或作用域结束时释放。 */
export interface PluginScopedService {
  readonly key: string;
  readonly scope: PluginScopeLevel;
  readonly dependencies?: readonly string[];
  create(context: PluginScopeContext, services: PluginServiceResolver): unknown | Promise<unknown>;
  dispose?(value: unknown): void | Promise<void>;
}

export interface PluginServiceResolver {
  forPlugin?(owner: string): PluginServiceResolver;
  install?<T>(create: () => Promise<T>): Promise<T>;
  onInterrupt?(handler: (reason: string) => void): void;
  resolve<T = unknown>(key: string): Promise<T>;
  onDispose(dispose: () => void | Promise<void>): void;
}

export interface PluginScopeInstallation extends PluginServiceResolver, PluginDisposable {
  blockPlugins(owners: readonly string[]): void;
  revokePlugins(owners: readonly string[]): Promise<void>;
  forPlugin(owner: string): PluginServiceResolver;
  interrupt(reason: string): void;
  readonly scope: PluginScopeLevel;
  dispose(): Promise<void>;
}

export interface PluginRuntimeContext {
  readonly run: RunContext;
  readonly config: AgentConfig;
  readonly services: PluginRuntimeServices;
}

/** 组合根按运行提供的领域无关 Adapter；插件不得自行读取宿主健康实现。 */
export interface PluginRuntimeServices {
  assets?(): Promise<{
    readonly packages: readonly LoadedExpertPackage[];
    readonly experts?: ExpertSource;
    readonly selection?: SummonRef;
  }>;
  onPermissionApproval?(
    handler: (input: {
      readonly request: PermissionRequest;
      readonly scope: 'workspace';
    }) => boolean | Promise<boolean>,
  ): void;
  readonly auxiliaryModelTransport?: AuxiliaryModelTransportFactory;
  readonly scope?: PluginServiceResolver;
  onDispose?(dispose: () => void | Promise<void>): void;
  readonly hostKind?: 'desktop' | 'cli';
  daemonHealth(): HealthVerdict;
  modelProfiles?(): ModelProfileDoc | Promise<ModelProfileDoc>;
  readonly fetch?: typeof fetch;
  configuration?(namespace: string): Readonly<Record<string, unknown>> | undefined;
  updateConfiguration?(namespace: string, patch: Readonly<Record<string, unknown>>): Promise<void>;
  capabilityEnabled?(id: string): boolean;
  readonly lifecycleId?: string;
}

export interface PluginEventPresentation {
  readonly id: string;
  readonly eventType: string;
  summarize(event: AgentEvent):
    | readonly {
        readonly text: string;
        readonly tone?: 'normal' | 'muted' | 'success' | 'warning';
      }[]
    | undefined;
}

export interface PluginRuntimePatch {
  readonly expert?: AgentConfig['expert'];
  readonly runtimeWritableRoots?: readonly string[];
  readonly extraWritableRoots?: readonly string[];
  readonly toolFinalizers?: AgentConfig['toolFinalizers'];
  readonly boundaryForTools?: AgentConfig['boundaryForTools'];
  readonly toolExtensions?: readonly ToolExtension[] | undefined;
  readonly agentExtensions?: readonly AgentExtension[] | undefined;
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  readonly promptFlags?: Readonly<Record<string, boolean>> | undefined;
  readonly promptVars?: Readonly<Record<string, string>> | undefined;
}

export interface PluginRuntimeContextContribution {
  readonly id: string;
  contribute(context: PluginRuntimeContext): PluginRuntimePatch | Promise<PluginRuntimePatch>;
}

export interface OwnedPluginContribution<T> {
  readonly pluginId: PluginId;
  readonly contribution: T;
}

export interface OwnedPluginControlMethod {
  readonly pluginId: PluginId;
  readonly method: string;
  readonly contribution: PluginControlMethod;
}

export interface OwnedPluginCliCommand {
  readonly pluginId: PluginId;
  readonly command: PluginCliCommand;
}

export interface KernelPluginDefinition<R> {
  readonly manifest: KernelPluginManifest;
  activate(registry: R): void | Promise<void>;
}
