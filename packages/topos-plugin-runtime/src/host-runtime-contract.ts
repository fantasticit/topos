import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginMigrationModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog } from './bundled-catalog.js';
import type { BundledPluginLoadOptions } from './bundled-loader.js';
import type { PluginActivationOutcome, PluginCandidateSource } from './candidate-pipeline.js';
import type { PluginContributionRegistry } from './contribution-registry.js';
import type { PluginProjectionDroppedListener } from './projection-diagnostics.js';

export interface PluginRuntimeDiagnostic {
  readonly source: PluginCandidateSource;
  readonly code: string;
  readonly reason: string;
  readonly pluginId?: string;
  readonly packageRoot: string;
}

export interface PluginRuntimeHostOptions {
  readonly bundled?: {
    readonly catalog: BundledPluginCatalog;
    readonly root: string;
    readonly importModule?: BundledPluginLoadOptions['importModule'];
    /** 缺省全量；只有组合根判定为随发行物目录时才给 `'structural'`。 */
    readonly contentVerification?: BundledPluginLoadOptions['contentVerification'];
  };
  /** 组合根显式授权发现的本地插件包目录。 */
  readonly localRoot?: string;
  /** 可信 proof 的验证与追加导入；必须先于任何插件 manifest 读取。 */
  readonly beforeDiscovery?: () => Promise<void>;
  /**
   * 启动时的启用裁决。第三个参数是全部候选清单：判据（`resolvePluginEnablement`）要整张表才判得出
   * 级联与「钉死项的必需依赖强制开启」，只看单个清单会与运行装配给出不同答案。
   */
  readonly enabled?: (
    manifest: ToposPluginManifest,
    source: PluginCandidateSource,
    candidates: readonly ToposPluginManifest[],
  ) => boolean;
  /** 发现与摘要校验之后、执行任何行为入口之前的通用迁移/策略门闩。 */
  readonly beforeActivation?: (
    catalog: readonly PluginRuntimeCatalogEntry[],
  ) => Promise<readonly PluginPreActivationBlock[]>;
  /** 插件投影被守卫丢弃时的诊断出口（组合根接到自己的日志）；缺席即静默降级。 */
  readonly onProjectionDropped?: PluginProjectionDroppedListener;
  /**
   * 只做发现与迁移，不激活任何插件；由调用方稍后经 `setEnabledPluginIds` 激活。
   * 这段时间里本该激活的插件报 `activating`，不报 `disabled`：它们没有被停用。
   */
  readonly deferActivation?: boolean;
  /** 启动耗时的诊断出口（组合根接到自己的日志）：逐步报发现与每个插件的载入、激活；缺席即不记。 */
  readonly onStartupTrace?: PluginStartupTraceListener;
}

/** 收一行不带换行的启动诊断。只含插件标识与耗时，不含插件载荷。 */
export type PluginStartupTraceListener = (line: string) => void;

export interface PluginPreActivationBlock {
  readonly pluginId: string;
  readonly state: Extract<
    PluginState,
    'approval-required' | 'migration-pending' | 'failed' | 'incompatible' | 'unavailable'
  >;
  readonly code: string;
  readonly reason: string;
}

export interface PluginRuntimeHost {
  readonly registry: PluginContributionRegistry;
  /** 已通过发现与摘要校验的权威目录；禁用项仍保留，供 management surface 使用。 */
  readonly catalog: readonly PluginRuntimeCatalogEntry[];
  readonly outcomes: readonly PluginActivationOutcome[];
  readonly diagnostics: readonly PluginRuntimeDiagnostic[];
  readonly disabledPluginIds: readonly string[];
  snapshot(): PluginRuntimeSnapshot;
  /** 装配或切换时，其他本地插件的激活失败只记入各自状态。 */
  setEnabledPluginIds(
    pluginIds: ReadonlySet<string>,
    request?: { readonly pluginId?: string },
  ): Promise<void>;
  revoke(): Promise<void>;
}

export interface PluginRuntimeSnapshot {
  readonly revision: number;
  readonly catalog: readonly PluginRuntimeCatalogEntry[];
  readonly disabledPluginIds: readonly string[];
}

export interface PluginRuntimeCatalogEntry {
  readonly manifest: ToposPluginManifest;
  readonly source: PluginCandidateSource;
  readonly packageRoot: string;
  readonly digest: string;
  /** 候选来源的 eligibility；不等同于 Host executable grant。 */
  readonly nativeCapabilities: readonly string[];
  readonly nativeCapabilityPolicies?: Readonly<Record<string, unknown>> | undefined;
  readonly state: PluginState;
  readonly code?: string | undefined;
  readonly reason?: string | undefined;
  /** 迁移入口与行为启用状态无关；调用方仍须先完成授信与来源所有权校验。 */
  readonly loadMigration?: (() => Promise<ToposPluginMigrationModule>) | undefined;
}
