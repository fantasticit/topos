import { readDisabledCapabilities } from './capability-state.js';
import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import type { ToposHost } from './host.js';

/**
 * 这一轮真正装上的那些能力块。
 *
 * 外部运行时的多个入口共用同一判据，避免各自读取能力偏好后产生不同快照。
 */
export async function enabledCapabilitiesOf(host: ToposHost): Promise<ReadonlySet<string>> {
  return capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
}
