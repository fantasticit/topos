import { pluginExternalPorts } from './plugin-network.js';
import { requireBackgroundModel } from './local-model-provider.js';
import type { PluginControlContext, PluginDataScopeHandle } from '@topos/plugin-node-api';
import { createPluginExtensionSlotAccess } from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';
import { hostExpertPackagesOf } from './host-expert-packages.js';
import { createPluginAgentAccess, type UnownedPluginAgentAccess } from './plugin-agent-access.js';
import { createPluginClientAppearanceAccess } from './plugin-client-appearance.js';
import { createPluginHtmlPreviewAccess } from './plugin-html-preview-access.js';
import { createPluginNativeRevealAccess } from './plugin-native-reveal-access.js';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { createPluginToolApprovalAccess } from './plugin-tool-approvals.js';
import { createPluginWorkspaceAccess } from './plugin-workspace-access.js';
import { isPluginModelBound } from './plugin-model-status.js';
import { pluginEnablementOf } from './enabled-plugin-set.js';
import { createPluginPlatform } from './plugin-platform.js';

export type UnownedPluginPlatformContext = Omit<PluginControlContext, 'agent'> & {
  readonly agent: UnownedPluginAgentAccess;
};

export function createPluginPlatformContext(
  host: ToposHost,
  userScope?: PluginDataScopeHandle,
): UnownedPluginPlatformContext;
export function createPluginPlatformContext(
  host: ToposHost,
  userScope: PluginDataScopeHandle | undefined,
  owner: string,
): PluginControlContext;

/** control 与共享目录拿到同一组领域无关平台端口，避免两条 broker 路径逐渐漂移。 */
export function createPluginPlatformContext(
  host: ToposHost,
  userScope?: PluginDataScopeHandle,
  owner?: string,
): PluginControlContext {
  const platform = createPluginPlatform(host);
  const toolApprovals = createPluginToolApprovalAccess(host, owner);
  return Object.freeze({
    ...pluginExternalPorts(host, owner),
    home: host.process.home,
    pid: host.pid,
    environment: host.env,
    ...(host.selectedWorkspaceId === null ? {} : { workspaceId: host.selectedWorkspaceId }),
    runtime: host.process,
    userId: host.userId,
    userProfile: Object.freeze({
      read: async () =>
        Object.freeze({
          displayName: (await host.desktopSettings()).displayName,
        }),
    }),
    sessions: createPluginSessionAccess(host),
    models: {
      isBound: (key: string) => isPluginModelBound(host, key),
      async require(profileId?: string): Promise<void> {
        requireBackgroundModel((await host.requireModel(profileId)).profile);
      },
    },
    capabilities: {
      isEnabled: platform.isCapabilityEnabled,
      async isAvailable(key: string): Promise<boolean> {
        const enablement = await pluginEnablementOf(host);
        return enablement.states.some(
          (state) => state.key === key && enablement.runnable.has(state.pluginId),
        );
      },
    },
    clientAppearance: createPluginClientAppearanceAccess(host),
    workspace: createPluginWorkspaceAccess(host),
    expertPackages: { list: () => hostExpertPackagesOf(host) },
    agent: createPluginAgentAccess(host, owner),
    diagnostics: platform.diagnostics,
    extensionSlots: createPluginExtensionSlotAccess(host.pluginContributions),
    nativeReveal: createPluginNativeRevealAccess(),
    htmlPreview: createPluginHtmlPreviewAccess(host),
    ...(toolApprovals === undefined ? {} : { toolApprovals }),
    ...(userScope === undefined ? {} : { userScope }),
  });
}
