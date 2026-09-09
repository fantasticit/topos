import { useCallback, useMemo } from 'react';

import { setCapabilityEnabled } from '@/features/capabilities/data/index.js';
import { connectorPort } from '@/features/connectors/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import type { LiveAction } from './live-state.js';

export function useConnectorPort(bridge: HostBridge | undefined) {
  return useMemo(() => (bridge === undefined ? undefined : connectorPort(bridge)), [bridge]);
}

export function useEnableMcp(
  bridge: HostBridge | undefined,
  dispatchLive: (action: LiveAction) => void,
): () => Promise<void> {
  return useCallback(async () => {
    if (bridge === undefined) {
      throw new Error('尚未连接后台服务，请连接后重试。');
    }
    const capabilities = await setCapabilityEnabled(bridge, 'mcp', true);
    if (!capabilities?.some((row) => row.id === 'mcp' && row.enabled)) {
      throw new Error('MCP 服务未能启用，请检查部署策略或连接状态。');
    }
    dispatchLive({ type: 'hydrate', capabilities });
  }, [bridge, dispatchLive]);
}
