import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { updateMcpConfig, upsertMcpServer } from '@topos/plugin-mcp';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-mcp']));
}, 30_000);

afterAll(async () => {
  await plugins.dispose();
});

function withHost(run: (host: ToposHost) => Promise<void>): Promise<void> {
  return platformWithHost(run, {
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

function ownerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('mcp.list'),
  );
  if (owner === undefined) {
    throw new Error('MCP control 未进入真实插件目录。');
  }
  return owner.manifest.id;
}

describe('MCP 插件控制面装配', () => {
  it('服务清单经真实插件目录和 plugin.call 读取并保持秘密脱敏', async () => {
    await withHost(async (host) => {
      await updateMcpConfig(host.process.docs, (current) =>
        upsertMcpServer(current, {
          id: 'wire',
          name: '装配服务',
          transport: 'stdio',
          command: 'node',
          env: { TOKEN: { operation: 'replace', value: { source: 'literal', value: 'secret' } } },
          toolApproval: 'ask',
        }),
      );

      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'mcp-list',
        method: 'plugin.call',
        params: { pluginId: ownerId(), method: 'mcp.list', params: {} },
      });

      expect(reply).toMatchObject({ result: { servers: [{ id: 'wire' }] } });
      expect(JSON.stringify(reply)).not.toContain('secret');
    });
  });
});
