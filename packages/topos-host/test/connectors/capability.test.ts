import { expect, it } from 'vitest';

import { handleCapability } from '@/capability-rpc.js';
import { handleConnector } from '@/connectors/rpc.js';
import { connectorServicesEnabled, startConnectorServices } from '@/connectors/wiring.js';

import { withHost } from '../support.js';

it('连接器能力关闭与恢复立即控制后台服务', async () => {
  await withHost(async (host) => {
    const stop = await startConnectorServices(host);
    try {
      expect(connectorServicesEnabled(host)).toBe(true);

      await handleCapability(host, 'capability.set', { id: 'connectors', enabled: false });
      expect(connectorServicesEnabled(host)).toBe(false);
      await expect(
        handleConnector(host, 'connector.auth.begin', { provider: 'weixin' }),
      ).rejects.toThrow('连接器功能已停用');

      await handleCapability(host, 'capability.set', { id: 'connectors', enabled: true });
      expect(connectorServicesEnabled(host)).toBe(true);
    } finally {
      await stop();
    }
  });
});
