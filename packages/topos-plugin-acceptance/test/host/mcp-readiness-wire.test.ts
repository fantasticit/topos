/**
 * **MCP 经通用就绪口子在「插件」页卡片上说出「还没有可用的服务」**（`topos-plugin-readiness-status`
 * 第二个生产消费者）。
 *
 * 真实发行目录里的 `@topos/plugin-mcp`：没有任何已启用的服务器时卡片有 `needsConfig`；写入一个
 * 已启用的服务器后消失；经 `plugin.call` 停用它后再出现。宿主不认识 MCP——这一行完全来自插件自报。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { setMcpServerEnabled, updateMcpConfig, upsertMcpServer } from '@topos/plugin-mcp';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const MCP_PLUGIN = '@topos/plugin-mcp';
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set([MCP_PLUGIN]));
});

afterAll(async () => {
  await plugins?.dispose();
});

async function needsConfigOf(host: ToposHost): Promise<string | undefined> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
  const rows = ('result' in reply ? reply.result : []) as readonly {
    readonly id: string;
    readonly enablement: { readonly needsConfig?: string };
  }[];
  return rows.find((row) => row.id === MCP_PLUGIN)?.enablement.needsConfig;
}

describe('MCP 的就绪自报', () => {
  it('卡片的 needsConfig 随「有没有已启用的服务器」出现与消失', async () => {
    await withHost(
      async (host) => {
        expect(await needsConfigOf(host)).toBeDefined();

        // 启用一个服务器要先过连接测试（配置页的「测试并启用」）；这里直接写配置，就绪判据只看配置。
        await updateMcpConfig(host.process.docs, (current) =>
          upsertMcpServer(current, {
            id: 'wire',
            name: '装配服务',
            transport: 'stdio',
            command: 'node',
            toolApproval: 'ask',
          }),
        );
        // 新加的服务器缺省停用：配置里有服务器，但仍没有可用的。
        expect(await needsConfigOf(host)).toBeDefined();

        await updateMcpConfig(host.process.docs, (current) =>
          setMcpServerEnabled(current, 'wire', true),
        );
        expect(await needsConfigOf(host)).toBeUndefined();

        const disabled = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.call',
          params: {
            pluginId: MCP_PLUGIN,
            method: 'mcp.set-enabled',
            params: { id: 'wire', enabled: false },
          },
        });
        expect('result' in disabled).toBe(true);
        expect(await needsConfigOf(host)).toBeDefined();
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });
});
