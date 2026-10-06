import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginMigrationModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog } from './bundled-catalog.js';
import type { BundledPluginLoadOptions } from './bundled-loader.js';
import type {
  PluginActivationOutcome,
  PluginCandidate,
  PluginCandidateSource,
} from './candidate-pipeline.js';
import { VERIFIED_LEGACY_COMPAT_AUTHORITY } from './compat-authority.js';
import type { PluginContributionRegistry } from './contribution-registry.js';
import type { InstalledPluginDiscoveryOptions } from './installed-discovery.js';
import type { InstalledLifecycleOptions, InstalledPluginLifecycle } from './installed-lifecycle.js';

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
  };
  readonly installedRoot?: string;
  readonly installedImportModule?: InstalledPluginDiscoveryOptions['importModule'];
  readonly installedLifecycle?: InstalledLifecycleOptions;
  readonly [VERIFIED_LEGACY_COMPAT_AUTHORITY]?: true;
  /** 可信 proof 的验证与追加导入；必须先于任何 installed manifest 读取。 */
  readonly beforeInstalledDiscovery?: () => Promise<void>;
  readonly allowInstalledOverride?: boolean;
  readonly enabled?: (manifest: ToposPluginManifest, source: PluginCandidateSource) => boolean;
  /** 发现与摘要校验之后、执行任何行为入口之前的通用迁移/策略门闩。 */
  readonly beforeActivation?: (
    catalog: readonly PluginRuntimeCatalogEntry[],
  ) => Promise<readonly PluginPreActivationBlock[]>;
}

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
  readonly installedLifecycle?: InstalledPluginLifecycle;
  snapshot(): PluginRuntimeSnapshot;
  setEnabledPluginIds(pluginIds: ReadonlySet<string>): Promise<void>;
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
  readonly compatArtifact?: PluginCandidate['compatArtifact'];
  readonly state: PluginState;
  readonly code?: string | undefined;
  readonly reason?: string | undefined;
  /** 迁移入口与行为启用状态无关；调用方仍须先完成授信与来源所有权校验。 */
  readonly loadMigration?: (() => Promise<ToposPluginMigrationModule>) | undefined;
  /** 只加载 discovery 捕获的声明式数据快照；不再访问原安装路径。 */
  readonly loadCompat?: (() => Promise<unknown>) | undefined;
}
