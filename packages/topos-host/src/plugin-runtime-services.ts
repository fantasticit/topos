import {
  readSystemConfig,
  expertsWithPlugins,
  type PluginRuntimeServices,
  type RunContext,
} from '@topos/core';
import { kernelExpertPackagesOf, kernelPluginExpertsOf } from './kernel-plugins.js';
import { hostAssetSelection } from './plugin-asset-selection.js';
import type { ToposHost } from './host.js';
import { readDesktopConfig } from './desktop-config.js';
import { daemonHeartbeatPath, readHealth } from './health/index.js';
import { updatePluginConfiguration } from './plugin-configuration.js';
import { auxiliaryModelTransport } from './auxiliary-model-transport.js';

/** 组合根只提供原始事实；模型绑定、窗口策略和配置含义归插件。 */
export async function hostPluginRuntimeServices(
  host: ToposHost,
  enabled: ReadonlySet<string>,
  run?: RunContext,
): Promise<PluginRuntimeServices> {
  const config = await readSystemConfig(host.process.docs);
  return {
    hostKind: 'desktop',
    lifecycleId: host.lifecycleId,
    modelProfiles: () => config.models,
    capabilityEnabled: (id) => enabled.has(id),
    fetch: globalThis.fetch,
    auxiliaryModelTransport,
    assets: async () => {
      const selection =
        run === undefined
          ? undefined
          : await hostAssetSelection(host, run.session.workspace, run.session.sessionId);
      return {
        packages: await kernelExpertPackagesOf(host),
        ...(run
          ? {
              experts: expertsWithPlugins(
                run.session.workspace.experts,
                await kernelPluginExpertsOf(host),
              ),
            }
          : {}),
        ...(selection ? { selection } : {}),
      };
    },
    updateConfiguration: (namespace, patch) => updatePluginConfiguration(host, namespace, patch),
    configuration: (namespace) => {
      if (namespace === 'environment') {
        return host.env;
      }
      if (namespace === 'desktop') {
        return { ...readDesktopConfig(host.process.home) };
      }
      const value = config.extensions?.[namespace];
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Readonly<Record<string, unknown>>)
        : undefined;
    },
    daemonHealth: () =>
      readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: Date.now() }),
  };
}
