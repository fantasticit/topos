import { observeProcessBackend } from './native/process-monitor.js';
import type {
  PluginDataScopeHandle,
  PluginDataScopeIdentity,
  PluginIdentity,
  PluginProcessAccessProvider,
} from '@topos/plugin-node-api';
import {
  createNodeProcessPlatform,
  processExecutableBinding,
  type NodeProcessBackendPort,
  type NodeProcessLaunchRequestV1,
  type NodeProcessLaunchResultV1,
  type ProcessDeploymentCeilingV1,
  type ProcessExecutableResolver,
  type ProcessGrantIdentityV1,
} from '@topos/plugin-node-api/node';
import { createScopeEpoch } from '@topos/plugin-runtime';

import { processTaskRoot } from './plugin-process-tasks.js';
import type { ToposHost } from './host.js';
import { createPluginProcessScope, type PluginProcessScope } from './plugin-process-scope.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

export interface HostProcessPolicyOptions {
  readonly backend: NodeProcessBackendPort;
  readonly deployment: ProcessDeploymentCeilingV1;
  readonly resolver?: ProcessExecutableResolver | undefined;
  readonly now?: (() => Date) | undefined;
  /** 组合根按 run scope 解析的规范绝对工作区根；不接受插件提供路径。 */
  readonly workspaceRootOf?:
    ((scope: PluginDataScopeIdentity) => string | Promise<string>) | undefined;
}

interface InstalledHostProcessPolicy {
  readonly policy: ReturnType<typeof createNodeProcessPlatform>['policy'];
  readonly provider: PluginProcessAccessProvider;
  readonly deployment: ProcessDeploymentCeilingV1;
  readonly close: () => Promise<void>;
}

const policies = new WeakMap<ToposHost, InstalledHostProcessPolicy>();

export function installHostProcessPolicy(host: ToposHost, options: HostProcessPolicyOptions): void {
  const platform = createNodeProcessPlatform({
    docs: host.process.docs,
    backend: observeProcessBackend(host, options.backend),
    deployment: options.deployment,
    home: host.process.home,
    environment: host.env,
    ...(options.resolver === undefined ? {} : { resolver: options.resolver }),
    ...(options.now === undefined ? {} : { now: options.now }),
    workspaceRootOf: options.workspaceRootOf ?? ((scope) => processTaskRoot(host, scope.id)),
    catalogOf: (plugin) => {
      const entry = pluginCatalogOf(host).find(
        (candidate) =>
          candidate.manifest.id === plugin.id && candidate.manifest.version === plugin.version,
      );
      return entry?.source === 'bundled' ? { ...entry, source: entry.source } : undefined;
    },
  });
  policies.set(host, {
    policy: platform.policy,
    provider: platform.provider,
    deployment: options.deployment,
    close: platform.close,
  });
}

export function hostProcessDeployment(host: ToposHost): ProcessDeploymentCeilingV1 | undefined {
  return policies.get(host)?.deployment;
}

export async function launchHostPluginProcess(
  host: ToposHost,
  request: NodeProcessLaunchRequestV1,
): Promise<NodeProcessLaunchResultV1> {
  const policy = policies.get(host);
  return policy === undefined
    ? { ok: false, code: 'process-policy-unavailable' }
    : policy.policy.launch(request);
}

export async function revokeHostProcessGrant(
  host: ToposHost,
  identity: ProcessGrantIdentityV1,
): Promise<void> {
  const policy = policies.get(host);
  if (policy === undefined) {
    throw new Error('process policy 未安装，不能撤销授权。');
  }
  // 绑定方式以当前清单为准：入口绑定的授权不随包摘要变化，撤销要覆盖所有包摘要。
  const executable = pluginCatalogOf(host)
    .find((entry) => entry.manifest.id === identity.plugin.id)
    ?.manifest.runtime.nativeCapabilities?.find(
      (request) => request.id === 'process' && request.requestId === identity.requestId,
    )
    ?.executables.find((candidate) => candidate.id === identity.executableId);
  await policy.policy.revoke(identity, processExecutableBinding(executable));
}

export function createHostPluginProcessScope(
  host: ToposHost,
  plugin: PluginIdentity,
): PluginProcessScope | undefined {
  const provider = hostPluginProcessAccessProvider(host);
  if (provider === undefined) {
    return undefined;
  }
  const epoch = createScopeEpoch('user', host.userId);
  const local = epoch.handle();
  const scope: PluginDataScopeHandle = Object.freeze({
    assertActive: () => Object.freeze({ ...local.assertActive(), plugin, kind: 'user' as const }),
    onInvalidate: (listener: () => void) => local.onInvalidate(listener),
  });
  const access = provider.access(plugin, scope);
  const owned = createPluginProcessScope(access);
  return Object.freeze({
    access: owned.access,
    async close() {
      epoch.expire();
      await owned.close();
    },
  });
}

/** Host 与 CLI 共用同一 owner/scope→声明式 access 组合接口；策略实现仍由各组合根拥有。 */
export function hostPluginProcessAccessProvider(
  host: ToposHost,
): PluginProcessAccessProvider | undefined {
  if (!policies.has(host)) {
    return undefined;
  }
  return policies.get(host)?.provider;
}

export async function disposeHostProcessPolicy(host: ToposHost): Promise<void> {
  const policy = policies.get(host);
  policies.delete(host);
  await policy?.close();
}
