import type { PluginIdentity } from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';
import { createPluginPeerAccess, type PluginPeerControlInvoker } from './plugin-peer-access.js';

export interface PluginDataScopeRuntimeOptions {
  /** 插件间调用（U10）的目标侧执行体；给了它，生命周期上下文才带按本代签发的 `peers`。 */
  readonly peerInvoker?: PluginPeerControlInvoker | undefined;
}

/**
 * 生命周期钩子上下文里的插件间调用端口（G3 / U10）。组合根没接目标侧执行体时不签发；
 * 接了就按调用方确切 generation 签发，授权与在途账本与 control 上下文同一份。
 */
export function scopePeersOf(
  registry: PluginContributionRegistry,
  invoker: PluginPeerControlInvoker | undefined,
  caller: PluginIdentity,
) {
  return invoker === undefined
    ? {}
    : { peers: createPluginPeerAccess({ registry, caller, invoke: invoker }) };
}
