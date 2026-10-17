import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readMcpConfig, updateMcpConfig, upsertMcpServer } from '@topos/plugin-mcp';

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
});

afterAll(async () => {
  await plugins?.dispose();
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
      await updateMcpConfig(
        host.process.docs,
        (current) =>
          upsertMcpServer(current, {
            id: 'wire',
            name: '装配服务',
            transport: 'stdio',
            command: 'node',
            env: { TOKEN: { operation: 'replace', value: { source: 'literal', value: 'secret' } } },
            toolApproval: 'ask',
          }),
        'local',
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

  it('配置写入由插件控制面拥有，不经过宿主 MCP 专用 RPC', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'mcp-upsert',
        method: 'plugin.call',
        params: {
          pluginId: ownerId(),
          method: 'mcp.upsert',
          params: {
            server: {
              id: 'plugin-owned',
              name: '插件控制服务',
              transport: 'stdio',
              command: 'node',
              toolApproval: 'ask',
            },
          },
        },
      });

      expect(reply).toMatchObject({ result: { servers: [{ id: 'plugin-owned' }] } });
      expect((await readMcpConfig(host.process.docs)).servers).toEqual([
        expect.objectContaining({ id: 'plugin-owned', enabled: false }),
      ]);
    });
  });

  it('连接器目录由 MCP 插件直接消费通用扩展槽', async () => {
    const providerOwner = { id: '@fixture/connector', version: '1.0.0', generation: 1 };
    const release = plugins.host.registry.register(
      providerOwner,
      'consumed-slot',
      '@topos/plugin-mcp.connectors',
      {
        definition: {
          id: 'fixture',
          name: 'Fixture',
          description: '测试连接器',
          serverIds: ['fixture-server'],
          setup: {
            kind: 'credentials',
            introduction: '填写测试凭据。',
            fields: [{ key: 'token', label: '令牌' }],
          },
        },
        commands: ['topos-managed:fixture'],
        createDraft: () => ({
          id: 'fixture-server',
          name: 'Fixture',
          transport: 'stdio',
          command: 'topos-managed:fixture',
          toolApproval: 'ask',
        }),
      },
    );
    try {
      await withHost(async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'mcp-connectors',
          method: 'plugin.call',
          params: { pluginId: ownerId(), method: 'mcp.connectors', params: {} },
        });

        expect(reply).toMatchObject({ result: [{ id: 'fixture', name: 'Fixture' }] });
      });
    } finally {
      release();
    }
  });
});
