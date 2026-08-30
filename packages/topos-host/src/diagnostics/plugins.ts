import type { ToposHost } from '../host.js';
import { kernelPluginRuntimeRegistrarOf } from '../kernel-plugins.js';
import {
  createHostPluginRuntime,
  hostPluginRuntimeFor,
  type HostPluginRuntime,
} from '../plugin-runtime.js';
import { daemonHeartbeatPath, readHealth } from '../health/index.js';
import { readDisabledCapabilities } from '../capability-state.js';
import { capabilityEnabledSet } from '../host-capabilities.js';
import { kernelPluginCapabilitiesOf } from '../kernel-plugins.js';
import { hostControlFacts } from '../plugin-adapter.js';

/** 独立诊断入口也可消费贡献；它不启动后台 process worker。 */
export async function diagnosticRuntimeOf(host: ToposHost): Promise<HostPluginRuntime> {
  return (
    hostPluginRuntimeFor(host) ??
    createHostPluginRuntime({
      process: host.process,
      capabilityEnabled: async (id) =>
        capabilityEnabledSet({
          env: host.env,
          disabled: await readDisabledCapabilities(host.process.docs),
          plugins: kernelPluginCapabilitiesOf(host),
        }).has(id),
      registrar: await kernelPluginRuntimeRegistrarOf(host),
      adapters: {
        host: {
          ...hostControlFacts(host),
          get selectedWorkspaceId() {
            return host.selectedWorkspaceId;
          },
          daemonHealth: () =>
            readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: Date.now() }),
        },
      },
    })
  );
}
