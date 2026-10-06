import type {
  PluginDataScopeHandle,
  PluginDataScopeIdentity,
  PluginIdentity,
  PluginProcessAccessProvider,
} from '@topos/plugin-node-api';
import { createPluginProcessAccessProvider } from '@topos/plugin-node-api';
import { createScopeEpoch } from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';
import { createPluginProcessScope, type PluginProcessScope } from './plugin-process-scope.js';
import {
  createHostProcessPolicy,
  type HostProcessBackendPort,
  type HostProcessLaunchRequestV1,
  type HostProcessLaunchResultV1,
} from './host-process-policy.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import {
  createHostProcessExecutableResolver,
  type ProcessExecutableResolver,
} from './process-executable-resolver.js';
import { createProcessGrantLedger } from './process-grant-ledger.js';
import type {
  ProcessDeploymentCeilingV1,
  ProcessGrantIdentityV1,
} from './process-policy-broker.js';

export interface HostProcessPolicyOptions {
  readonly backend: HostProcessBackendPort;
  readonly deployment: ProcessDeploymentCeilingV1;
  readonly resolver?: ProcessExecutableResolver | undefined;
  readonly now?: (() => Date) | undefined;
  /** 组合根按 run scope 解析的规范绝对工作区根；不接受插件提供路径。 */
  readonly workspaceRootOf?:
    ((scope: PluginDataScopeIdentity) => string | Promise<string>) | undefined;
}

interface InstalledHostProcessPolicy {
  readonly policy: ReturnType<typeof createHostProcessPolicy>;
  readonly provider: PluginProcessAccessProvider;
}

const policies = new WeakMap<ToposHost, InstalledHostProcessPolicy>();

export function installHostProcessPolicy(host: ToposHost, options: HostProcessPolicyOptions): void {
  const policy = createHostProcessPolicy({
    ledger: createProcessGrantLedger(host.process.docs, options.now),
    resolver: options.resolver ?? createHostProcessExecutableResolver(),
    backend: options.backend,
    deployment: options.deployment,
    pathValue: host.env.PATH,
    home: host.process.home,
    environment: host.env,
    catalogOf: (plugin) =>
      pluginCatalogOf(host).find(
        (entry) => entry.manifest.id === plugin.id && entry.manifest.version === plugin.version,
      ),
  });
  const provider = createPluginProcessAccessProvider({
    ...(options.workspaceRootOf === undefined ? {} : { workspaceRootOf: options.workspaceRootOf }),
    launcher: async ({ plugin, scope, launch, resolveWorkspaceCwd }) => {
      const result = await policy.launch({ plugin, scope, launch, resolveWorkspaceCwd });
      if (!result.ok) {
        throw new Error(`process capability 拒绝启动：${result.code}`);
      }
      return result.handle;
    },
  });
  policies.set(host, { policy, provider });
}

export async function launchHostPluginProcess(
  host: ToposHost,
  request: HostProcessLaunchRequestV1,
): Promise<HostProcessLaunchResultV1> {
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
  await policy.policy.revoke(identity);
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
  await policy?.policy.dispose();
}
