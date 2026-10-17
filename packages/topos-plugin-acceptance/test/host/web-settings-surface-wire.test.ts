/**
 * **「网页访问」配置页在桌面宿主上接通了**（`openspec/changes/topos-web-config-ui` tasks 1.6）。
 *
 * 真实发行目录里的 `@topos/plugin-web`：
 *
 *  1. 清单声明了插件页配置界面（`slot: settings` + `settingsPlacement: plugin`）与结果卡拦截器——平台据此在
 *     卡片上出「配置」，宿主与 App 都不认识网页访问；
 *  2. 经 `plugin.call` 读写往返：保存落进用户配置的本插件命名空间，答复里没有渠道密钥；
 *  3. 状态行的「未指定」与平台卡片上按模型槽生成的「尚未指定」同一判据（对拍）；指派别的渠道后，状态行的
 *     「渠道不支持」与卡片上插件自报的那句同时出现，再填端点并确认后两处同时消失。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readSystemConfig } from '@topos/core';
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

interface Reply {
  readonly search: { readonly kind: string };
  readonly form: Readonly<Record<string, unknown>>;
  readonly rejected?: unknown;
}

async function call(
  host: ToposHost,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Reply> {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.call',
    params: { pluginId: WEB_PLUGIN, method, params },
  });
  if (!('result' in response)) {
    throw new Error(JSON.stringify(response));
  }
  return response.result as Reply;
}

async function needsConfigOf(host: ToposHost): Promise<string | undefined> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
  const rows = ('result' in reply ? reply.result : []) as readonly {
    readonly id: string;
    readonly enablement: { readonly needsConfig?: string };
  }[];
  return rows.find((row) => row.id === WEB_PLUGIN)?.enablement.needsConfig;
}

const FORM = {
  endpoint: null,
  allowOtherChannel: false,
  proxy: null,
  noProxy: [],
  allowFakeIp: false,
};

describe('网页访问的配置页', () => {
  it('清单声明了插件页配置界面与结果卡拦截器', () => {
    const entry = plugins.host.catalog.find((plugin) => plugin.manifest.id === WEB_PLUGIN);
    const declares = entry?.manifest.declares;

    expect(
      (declares?.surfaces ?? []).filter(
        (surface) => surface.slot === 'settings' && surface.settingsPlacement === 'plugin',
      ),
    ).toHaveLength(1);
    expect((declares?.interceptors ?? []).map((one) => one.id)).toContain('web-search-card');
  });

  it('读写往返：保存落进本插件命名空间，答复里没有渠道密钥', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);

        const saved = await call(host, 'web.settings.save', {
          ...FORM,
          proxy: 'http://127.0.0.1:7890',
          allowFakeIp: true,
        });

        expect(saved.rejected).toBeUndefined();
        expect(saved.form).toMatchObject({ proxy: 'http://127.0.0.1:7890', allowFakeIp: true });
        expect(JSON.stringify(saved)).not.toContain('secret-key');
        expect((await readSystemConfig(host.process.docs)).extensions?.['topos.web']).toEqual({
          proxy: 'http://127.0.0.1:7890',
          fetch: { allowFakeIp: true },
        });
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });

  it('状态行与卡片对拍：未指定 / 渠道不支持 / 确认后可用，两处同时变', async () => {
    await withHost(
      async (host) => {
        // 夹具档案 p1 的渠道不是 DeepSeek。
        await provisionModel(host);

        // 未指定：卡片上是平台按模型槽生成的那句（不是插件自报），状态行是 unbound。
        expect((await call(host, 'web.settings.read')).search.kind).toBe('unbound');
        const unassigned = await needsConfigOf(host);
        expect(unassigned).toBeDefined();
        expect(unassigned).not.toBe(WEB_SEARCH_UNSUPPORTED_CHANNEL);

        await assignModel(host, WEB_SEARCH_MODEL_SLOT.key, 'p1');
        expect((await call(host, 'web.settings.read')).search.kind).toBe('channel-unsupported');
        expect(await needsConfigOf(host)).toBe(WEB_SEARCH_UNSUPPORTED_CHANNEL);

        const ready = await call(host, 'web.settings.save', {
          ...FORM,
          endpoint: 'https://search.test/anthropic/v1/messages',
          allowOtherChannel: true,
        });
        expect(ready.search.kind).toBe('ready-other-channel');
        expect(await needsConfigOf(host)).toBeUndefined();
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });
});
