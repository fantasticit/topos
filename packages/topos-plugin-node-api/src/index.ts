import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';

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

export interface ToolExtensionContribution {
  readonly toolExtension: ToolExtension;
}

export interface AgentExtensionContribution {
  readonly agentExtension: AgentExtension;
}

export interface RunInterceptorContribution {
  readonly runInterceptor: RunInterceptor;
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
