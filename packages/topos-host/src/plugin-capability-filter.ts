import type { KernelPluginRegistrar } from '@topos/core';
import type { ToposHost } from './host.js';
import { readDisabledCapabilities } from './capability-state.js';
import { capabilityEnabledSet } from './host-capabilities.js';

/** 没有能力声明的旧插件保持兼容；有声明的 owner 必须全部能力有效。 */
export async function pluginOwnerEnabled(
  host: ToposHost,
  plugins: KernelPluginRegistrar['capabilities'],
): Promise<(owner: string) => boolean> {
  const disabled = await readDisabledCapabilities(host.process.docs);
  const enabled = capabilityEnabledSet({ env: host.env, disabled, plugins });
  return (owner) =>
    plugins
      .filter((one) => one.pluginId === owner)
      .every((one) => enabled.has(one.contribution.id));
}
