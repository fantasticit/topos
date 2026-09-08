import { type McpPort } from '@/features/mcp/model/mcp-port.js';

import {
  activateMcp,
  importMcp,
  loadMcp,
  removeMcp,
  setMcpEnabled,
  testMcp,
  upsertMcp,
} from '@/features/mcp/data/mcp-commands.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

export function createMcpPort(
  bridge: HostBridge | undefined,
  capabilities: readonly CapabilityRow[],
): McpPort | undefined {
  const enabled = capabilities.some((capability) => capability.id === 'mcp' && capability.enabled);
  return bridge === undefined || !enabled
    ? undefined
    : {
        connectTencentMeeting: () =>
          bridge.call('mcp.tencent-meeting-connect', {}) as ReturnType<
            NonNullable<McpPort['connectTencentMeeting']>
          >,
        tencentMeetingStatus: () =>
          bridge.call('mcp.tencent-meeting-status', {}) as ReturnType<
            NonNullable<McpPort['tencentMeetingStatus']>
          >,
        cancelTencentMeeting: (id) => bridge.call('mcp.tencent-meeting-cancel', { id }),
        connectFeishu: () =>
          bridge.call('mcp.feishu-connect', {}) as ReturnType<
            NonNullable<McpPort['connectFeishu']>
          >,
        feishuStatus: () =>
          bridge.call('mcp.feishu-status', {}) as ReturnType<NonNullable<McpPort['feishuStatus']>>,
        cancelFeishu: (id) => bridge.call('mcp.feishu-cancel', { id }),
        configureManaged: (provider, fields) =>
          bridge.call('mcp.configure-managed', { provider, fields }),
        load: () => loadMcp(bridge),
        upsert: (server) => upsertMcp(bridge, server),
        remove: (id) => removeMcp(bridge, id),
        setEnabled: (id, enabled) => setMcpEnabled(bridge, id, enabled),
        test: (id) => testMcp(bridge, id),
        activate: (id) => activateMcp(bridge, id),
        import: (document, replace) => importMcp(bridge, document, replace),
      };
}
