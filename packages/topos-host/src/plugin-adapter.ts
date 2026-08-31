import type { PluginProcessContext } from '@topos/core';
import type { HealthVerdict } from '@topos/core/health';

import type { ToposHost } from './host.js';
import type { SandboxOption } from './types.js';
import { prepareHostAssetSelection } from './plugin-asset-selection.js';
import { readSessionLog } from './session-logs.js';
import { pluginConfiguration, updatePluginConfiguration } from './plugin-configuration.js';
import { capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import { kernelPluginCapabilitiesOf, kernelExpertPackagesOf } from './kernel-plugins.js';
import { revealCommandOf, revealPath } from './reveal.js';
import { HostError } from './errors.js';
import { observeHostSubscribers } from './plugin-subscribers.js';
import { removeKernelPlugin } from './kernel-trust.js';
import { hostSessionContext } from './plugin-sessions.js';
import { openHostPluginScope } from './plugin-scopes.js';
import { diagnosticRuntimeOf } from './diagnostics/plugins.js';

export function hostControlFacts(host: ToposHost) {
  return {
    userId: host.userId,
    get selectedWorkspaceId() {
      return host.selectedWorkspaceId;
    },
    environment: host.env,
    removePlugin: (owner: string) => removeKernelPlugin(host, owner),
    observeSubscribers: (listener: (count: number) => void) =>
      observeHostSubscribers(host, listener),
    notifyConfiguration: (namespace: string) => host.emitConfiguration(namespace),
    assets: async () => ({ packages: await kernelExpertPackagesOf(host) }),
    catalog: async (group: string, params: Readonly<Record<string, unknown>>) =>
      (await diagnosticRuntimeOf(host)).catalog(group, params),
    revealPath: async (target: string, isFile: boolean) => {
      const command = revealCommandOf(process.platform, target, isFile);
      if (!command) {
        throw new HostError(
          'REVEAL_UNSUPPORTED',
          '当前平台没有可用的文件管理器。请手动打开文件所在目录。',
        );
      }
      await revealPath(command);
    },
    configuration: (namespace: string) => pluginConfiguration(host, namespace),
    updateConfiguration: (namespace: string, patch: Readonly<Record<string, unknown>>) =>
      updatePluginConfiguration(host, namespace, patch),
    capabilityEnabled: async (id: string) =>
      capabilityEnabledSet({
        env: host.env,
        disabled: await readDisabledCapabilities(host.process.docs),
        plugins: kernelPluginCapabilitiesOf(host),
      }).has(id),
    openWorkspace: (workspaceId: string) => host.workspaceOf(workspaceId),
    openSession: async (workspaceId: string, sessionId: string) => {
      const context = hostSessionContext(host, await host.workspaceOf(workspaceId), sessionId);
      return { context, services: await openHostPluginScope(host, context) };
    },
    readSessionLog: (workspaceId: string, sessionId: string) =>
      readSessionLog(host, workspaceId, sessionId),
  };
}

export interface HostProcessAdapterOptions {
  readonly host: ToposHost;
  readonly processLock: unknown;
  readonly schedule?: unknown | undefined;
  readonly tickIntervalMs?: number | undefined;
  readonly enabled?: ((capabilityId: string) => boolean | Promise<boolean>) | undefined;
  readonly markBackgroundProgress?: (() => void) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly now?: (() => number) | undefined;
  readonly daemonHealth?: (() => HealthVerdict) | undefined;
  readonly previousAliveEpochMs?: number | undefined;
}

export function createAgentHostAdapter(host: ToposHost): object {
  return Object.freeze({
    createSession: (sessionId: string, workspaceId: string) =>
      host.createSession(sessionId, workspaceId),
    prepareAssetSelection: (workspaceId: string, sessionId: string, selection: unknown) =>
      prepareHostAssetSelection(host, workspaceId, sessionId, selection),
    submit: host.submit.bind(host),
    submitToSession: (
      workspaceId: string,
      sessionId: string,
      text: string,
      sandboxMode: SandboxOption,
      modelProfileId?: string,
    ) => host.submit(sessionId, text, sandboxMode, modelProfileId, undefined, workspaceId),
  });
}

/** 官方与外部插件共用的一份 host Adapter；它不包含插件 id 或领域分支。 */
export function createHostPluginAdapters(
  options: HostProcessAdapterOptions,
): PluginProcessContext['adapters'] {
  const host = options.host;
  return Object.freeze({
    host: Object.freeze({
      ...hostControlFacts(host),
      get selectedWorkspaceId() {
        return host.selectedWorkspaceId;
      },
      agentHost: createAgentHostAdapter(host),
      subscribe: host.onEnvelope.bind(host),
      processLock: options.processLock,
      ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
      ...(options.tickIntervalMs === undefined ? {} : { tickIntervalMs: options.tickIntervalMs }),
      ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
      ...(options.markBackgroundProgress === undefined
        ? {}
        : { markBackgroundProgress: options.markBackgroundProgress }),
      ...(options.onError === undefined ? {} : { onError: options.onError }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.daemonHealth === undefined ? {} : { daemonHealth: options.daemonHealth }),
      ...(options.previousAliveEpochMs === undefined
        ? {}
        : { previousAliveEpochMs: options.previousAliveEpochMs }),
    }),
  });
}
