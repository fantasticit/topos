/**
 * **网页访问经通用就绪口子在「插件」页卡片上说出「搜索服务不可用」**
 * （`topos-plugin-readiness-status` tasks 2.2）。
 *
 * 真实发行目录里的 `@topos/plugin-web`：「网页搜索」指派 DeepSeek 渠道的档案时卡片不提示；
 * 改指派别的渠道的档案（`web_search` 因此不装）时有 `needsConfig`。两格都已指派，平台按模型槽生成的
 * 那一句不出现——差别完全来自插件自报。宿主不认识网页访问。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WEB_SEARCH_MODEL_SLOT, WEB_SEARCH_UNSUPPORTED_CHANNEL } from '@topos/plugin-web';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { assignModel, provisionModel, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const WEB_PLUGIN = '@topos/plugin-web';
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set([WEB_PLUGIN]));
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
  return rows.find((row) => row.id === WEB_PLUGIN)?.enablement.needsConfig;
}

describe('网页访问的就绪自报', () => {
  it('「网页搜索」指派 DeepSeek 渠道无提示，改指派别的渠道即出现，改回即消失', async () => {
    await withHost(
      async (host) => {
        // 夹具档案 p1 的渠道不是 DeepSeek。
        await provisionModel(host);
        await host.upsertModel(
          {
            id: 'ds',
            displayName: '搜索档案',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            fillUsage: [],
          },
          'sk-fixture',
        );

        await assignModel(host, WEB_SEARCH_MODEL_SLOT.key, 'ds');
        expect(await needsConfigOf(host)).toBeUndefined();

        // 是插件自报的那一句，不是平台按模型槽生成的「尚未指定」。
        await assignModel(host, WEB_SEARCH_MODEL_SLOT.key, 'p1');
        expect(await needsConfigOf(host)).toBe(WEB_SEARCH_UNSUPPORTED_CHANNEL);

        await assignModel(host, WEB_SEARCH_MODEL_SLOT.key, 'ds');
        expect(await needsConfigOf(host)).toBeUndefined();
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });
});
