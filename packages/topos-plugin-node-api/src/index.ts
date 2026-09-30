import type { ToposPluginManifest } from '@topos/plugin-contract';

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
