export interface PluginProtocolVersion {
  readonly major: number;
  readonly minor: number;
}

export interface PluginRuntimeDeclaration {
  readonly entry: string;
}

export interface PluginDependencyDeclaration {
  readonly id: string;
  readonly range: string;
  readonly required: boolean;
}

export interface PluginCapabilityDeclaration {
  readonly title: string;
  readonly description: string;
  readonly defaultEnabled: boolean;
  readonly dependencies: readonly PluginDependencyDeclaration[];
  readonly modelSlots: readonly unknown[];
  readonly icon?: Readonly<Record<string, unknown>>;
}

export type PluginSurfaceSlot = 'route' | 'settings' | 'transcript-card' | 'composer-addon';
export type PluginSurfaceLayout = 'page' | 'workspace' | 'panel' | 'inline';
export type PluginSurfaceLifecycle = 'runtime' | 'management';

/** 插件自有的静态界面声明；实现入口始终相对插件包根。 */
export interface PluginSurfaceDeclaration {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly slot: PluginSurfaceSlot;
  readonly layout: PluginSurfaceLayout;
  readonly entry: string;
  readonly lifecycle: PluginSurfaceLifecycle;
}

export interface PluginContributionDeclarations {
  readonly tools: readonly unknown[];
  readonly prompts: readonly unknown[];
  readonly controls: readonly string[];
  readonly surfaces: readonly PluginSurfaceDeclaration[];
  readonly appActions: readonly unknown[];
  readonly events: readonly unknown[];
  readonly interceptors: readonly unknown[];
  readonly backgroundServices: readonly unknown[];
  readonly providedSlots: readonly unknown[];
  readonly consumedSlots: readonly unknown[];
}

export interface ToposPluginManifest {
  readonly id: string;
  readonly version: string;
  readonly protocol: PluginProtocolVersion;
  readonly runtime: PluginRuntimeDeclaration;
  readonly capability: PluginCapabilityDeclaration;
  readonly declares: PluginContributionDeclarations;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly extensions?: Readonly<{ metadata?: Readonly<Record<string, unknown>> }>;
}

export const PLUGIN_STATES = [
  'discovered',
  'approval-required',
  'disabled',
  'activating',
  'active',
  'incompatible',
  'migration-pending',
  'unavailable',
  'degraded',
  'failed',
  'draining',
  'disabled-with-leaks',
] as const;
export type PluginState = (typeof PLUGIN_STATES)[number];

export type PluginProtocolNegotiation =
  | {
      readonly compatible: true;
      readonly supported: PluginProtocolVersion;
      readonly requested: PluginProtocolVersion;
    }
  | {
      readonly compatible: false;
      readonly code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED';
      readonly supported: PluginProtocolVersion;
      readonly requested: PluginProtocolVersion;
    };

export function negotiatePluginProtocol(
  requested: PluginProtocolVersion,
  supported: PluginProtocolVersion,
): PluginProtocolNegotiation {
  if (requested.major !== supported.major) {
    return Object.freeze({
      compatible: false,
      code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      supported,
      requested,
    });
  }
  return Object.freeze({ compatible: true, supported, requested });
}

export class PluginManifestError extends Error {
  readonly code = 'PLUGIN_MANIFEST_INVALID';

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'PluginManifestError';
  }
}
