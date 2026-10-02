import type { OwnedPluginContribution, PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import type { PluginControlContribution } from '@topos/plugin-node-api';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import { kernelExpertPackagesOf } from './kernel-plugins.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { createPluginAgentAccess } from './plugin-agent-access.js';
import { createPluginClientAppearanceAccess } from './plugin-client-appearance.js';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { assertPluginSurfaceControlSession } from './plugin-surface.js';
import { createPluginWorkspaceAccess } from './plugin-workspace-access.js';

interface LegacyControlContributionLike {
  readonly methods: readonly string[];
  readonly handle: (
    context: ToposHost,
    method: string,
    params: Record<string, unknown>,
  ) => Promise<unknown>;
}

type ControlContributionLike = LegacyControlContributionLike | PluginControlContribution;

function isPlatformControl(control: ControlContributionLike): control is PluginControlContribution {
  return 'api' in control && control.api === 'topos.platform-control.v1';
}

function callablePlugin(host: ToposHost, pluginId: string): PluginRuntimeCatalogEntry {
  const plugin = pluginCatalogOf(host).find((entry) => entry.manifest.id === pluginId);
  if (plugin === undefined) {
    throw new HostError('PLUGIN_NOT_FOUND', '未找到该插件。请刷新插件列表后重试。', {
      rpcCode: -32602,
    });
  }
  if (plugin.state === 'disabled') {
    throw new HostError('PLUGIN_DISABLED', '此插件已停用。请先在插件页启用后重试。');
  }
  if (plugin.state !== 'active' && plugin.state !== 'degraded') {
    throw new HostError(
      'PLUGIN_UNAVAILABLE',
      '此插件当前不可用。请在插件页查看状态并解决加载问题后重试。',
      { details: { state: plugin.state } },
    );
  }
  return plugin;
}

function controlValue(record: OwnedPluginContribution | undefined): ControlContributionLike | null {
  if (record === undefined || typeof record.value !== 'object' || record.value === null) {
    return null;
  }
  const value = record.value as Readonly<Record<string, unknown>>;
  if (
    !Array.isArray(value.methods) ||
    !value.methods.every((method) => typeof method === 'string') ||
    typeof value.handle !== 'function'
  ) {
    return null;
  }
  return value as unknown as ControlContributionLike;
}

function registeredControl(
  host: ToposHost,
  pluginId: string,
  method: string,
): ControlContributionLike {
  const registered = host.pluginContributions
    ?.list('control')
    .filter((entry) => entry.plugin.id === pluginId && entry.id === method)
    .sort((left, right) => right.plugin.generation - left.plugin.generation)[0];
  const control = controlValue(registered);
  if (control === null || !control.methods.includes(method)) {
    throw new HostError(
      'PLUGIN_CONTROL_UNAVAILABLE',
      '此插件操作当前不可用。请重新加载插件后重试。',
    );
  }
  return control;
}

/** 固定 wire 方法；插件方法只在自身清单和按归属绑定的运行时注册表中出现。 */
export async function callPluginControl(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<unknown> {
  const pluginId = requiredString(params, 'pluginId');
  const method = requiredString(params, 'method');
  const surfaceSession = optionalString(params, 'surfaceSession');
  if (surfaceSession !== undefined) {
    assertPluginSurfaceControlSession(host, surfaceSession, pluginId);
  }
  const plugin = callablePlugin(host, pluginId);
  if (!plugin.manifest.declares.controls.includes(method)) {
    throw new HostError('PLUGIN_CONTROL_UNDECLARED', '此插件未声明该操作，调用已被拒绝。', {
      rpcCode: -32601,
    });
  }
  const input = params.params === undefined ? {} : asRecord(params.params, 'params.params');
  const control = registeredControl(host, pluginId, method);
  return isPlatformControl(control)
    ? control.handle(
        {
          home: host.process.home,
          runtime: host.process,
          userId: host.userId,
          sessions: createPluginSessionAccess(host),
          models: {
            async require(profileId?: string): Promise<void> {
              await host.requireModel(profileId);
            },
          },
          clientAppearance: createPluginClientAppearanceAccess(host),
          workspace: createPluginWorkspaceAccess(host),
          expertPackages: { list: () => kernelExpertPackagesOf(host) },
          agent: createPluginAgentAccess(host),
        },
        method,
        input,
      )
    : control.handle(host, method, input);
}
