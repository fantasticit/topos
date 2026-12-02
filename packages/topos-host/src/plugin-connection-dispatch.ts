import {
  CONNECTION_CONTRIBUTION_ID,
  CONNECTION_CONTRIBUTION_KIND,
  isConnectionContribution,
  type PluginConnectionOperation,
  type PluginConnectionConnectResult,
} from '@topos/plugin-contract';
import { pluginInvocationLedgerOf, PluginInvocationError } from '@topos/plugin-runtime';
import type { PluginControlContext } from '@topos/plugin-node-api';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { controlContextOf } from './plugin-call-rpc.js';
import { HostError } from './errors.js';

/** 与控制贡献一样按归属、插件代和在途账本执行；连接不进入插件 controls。 */
export async function invokePluginConnection(
  host: ToposHost,
  pluginId: string,
  operation: PluginConnectionOperation,
  params: Record<string, unknown> = {},
  requestSignal?: AbortSignal,
) {
  const entry = pluginCatalogOf(host).find((row) => row.manifest.id === pluginId);
  const registry = host.pluginContributions;
  if (
    !entry?.manifest.connection ||
    entry.manifest.connection.kind === 'none' ||
    !['active', 'degraded'].includes(entry.state) ||
    !registry
  ) {
    throw new HostError(
      'PLUGIN_CONNECTION_UNAVAILABLE',
      '连接实现当前不可用，请启用插件并重新读取状态。',
    );
  }
  const matches = registry
    .list(CONNECTION_CONTRIBUTION_KIND)
    .filter(
      (row) =>
        row.id === CONNECTION_CONTRIBUTION_ID &&
        row.plugin.id === pluginId &&
        registry.generationState(row.plugin) === 'active',
    );
  const record = matches.length === 1 ? matches[0] : undefined;
  if (!record || !isConnectionContribution<PluginControlContext>(record.value)) {
    throw new HostError(
      'PLUGIN_CONNECTION_UNAVAILABLE',
      '插件未提供有效的连接实现，请更新插件后重试。',
    );
  }
  const implementation = record.value;
  try {
    return await pluginInvocationLedgerOf(registry).invoke<PluginConnectionConnectResult | void>(
      record,
      (generationSignal) => {
        const signal = requestSignal
          ? AbortSignal.any([generationSignal, requestSignal])
          : generationSignal;
        signal.throwIfAborted();
        const context = controlContextOf(host, record, signal);
        return operation === 'connect'
          ? implementation.connect(context, { ...params })
          : implementation[operation](context);
      },
    );
  } catch (error) {
    if (error instanceof PluginInvocationError) {
      const unknown = error.code === 'PLUGIN_CONTROL_OUTCOME_UNKNOWN';
      throw new HostError(
        unknown ? 'PLUGIN_CONNECTION_OUTCOME_UNKNOWN' : 'PLUGIN_CONNECTION_UNAVAILABLE',
        unknown
          ? '插件在连接操作期间被停用，结果尚未确认。请重新启用后读取连接状态。'
          : '连接实现已失效，请重新启用插件后重试。',
      );
    }
    throw error;
  }
}
