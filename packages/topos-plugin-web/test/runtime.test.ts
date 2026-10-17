/**
 * 装哪几件工具，以及每轮的设置从哪来。
 */
import type { ResolvedModelProfile, ToolContext, ToolExtensionContext } from '@topos/core';
import type { PluginResolvedModelBinding, PluginRunContext } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { webSettingsOf } from '@/config';
import { WEB_FETCH_EVENT } from '@/events';
import { webRunContribution, webToolExtension } from '@/runtime';
import { WEB_NAMESPACE } from '@/types';

import { startProxy, startServer } from './support/server';

function bindingAt(baseUrl: string, apiKey = 'sk-fixture'): PluginResolvedModelBinding {
  const profile = {
    id: 'p1',
    channelId: 'c1',
    displayName: '搜索用',
    remoteModelId: 'deepseek-chat',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    fillUsage: [],
    baseUrl,
    auth: 'bearer',
  } as ResolvedModelProfile;
  return { profile, apiKey };
}

const appended: unknown[][] = [];

function contextWith(extensions: Readonly<Record<string, unknown>> = {}): ToolExtensionContext {
  return {
    run: {
      signal: new AbortController().signal,
      session: {
        log: {
          append: async (events: unknown[]) => {
            appended.push(events);
            return [];
          },
        },
      },
    },
    config: { extensions },
    knownToolNames: () => [],
  } as unknown as ToolExtensionContext;
}

const names = (binding: PluginResolvedModelBinding | undefined, extensions = {}) =>
  webToolExtension(binding)(contextWith(extensions)).map((tool) => tool.name);

describe('装哪几件工具', () => {
  it('没绑搜索档案时只装 web_fetch', () => {
    expect(names(undefined)).toEqual(['web_fetch']);
  });

  it('绑了 DeepSeek 渠道的档案时两件都装', () => {
    expect(names(bindingAt('https://api.deepseek.com/v1'))).toEqual(['web_fetch', 'web_search']);
  });

  it('别的渠道：只给覆盖端点不装；覆盖端点加显式确认才装', () => {
    const other = bindingAt('http://127.0.0.1:8080/v1');
    const settingsWith = (search: object) => ({ [WEB_NAMESPACE]: webSettingsOf({ search }, {}) });
    const endpoint = 'https://search.test/messages';

    expect(names(other)).toEqual(['web_fetch']);
    expect(names(other, settingsWith({ baseUrl: endpoint }))).toEqual(['web_fetch']);
    expect(
      names(other, settingsWith({ baseUrl: endpoint, allowNonDeepseekChannel: true })),
    ).toEqual(['web_fetch', 'web_search']);
  });

  it('配置里点名一个不存在的服务商：不装 web_search', () => {
    const unknown = { [WEB_NAMESPACE]: webSettingsOf({ search: { provider: 'nope' } }, {}) };

    expect(names(bindingAt('https://api.deepseek.com'), unknown)).toEqual(['web_fetch']);
  });
});

const PRIVATE_GATEWAY = '10.0.0.5';

describe('搜索请求的出站路（裁决 Q2）', () => {
  it('用户填写的搜索端点解析到私网段：放行并经代理连接；同一设置下 web_fetch 对同一主机照旧拒绝', async () => {
    const origin = await startServer((_request, response) => response.end('{}'));
    const proxy = await startProxy(origin.port);
    try {
      const settings = webSettingsOf(
        {
          proxy: `http://127.0.0.1:${String(proxy.port)}`,
          search: { baseUrl: 'https://gw.test/anthropic/v1/messages' },
        },
        {},
      );
      const lookup = async () => [{ address: PRIVATE_GATEWAY, family: 4 as const }];
      const tools = webToolExtension(bindingAt('https://api.deepseek.com/v1'), { lookup })(
        contextWith({ [WEB_NAMESPACE]: settings }),
      );
      const search = tools.find((tool) => tool.name === 'web_search');
      const fetchTool = tools.find((tool) => tool.name === 'web_fetch');

      const fetched = await fetchTool?.execute({ url: 'https://gw.test/page' }, {} as ToolContext);
      expect(fetched?.output.startsWith('WEB_BLOCKED_URL')).toBe(true);
      expect(proxy.targets).toEqual([]);

      // 本机代理把 CONNECT 转给明文服务器，TLS 握手必败；要证的是请求已被放行、代理连向校验过的私网地址。
      const searched = await search?.execute({ queries: ['天气'] }, {} as ToolContext);
      expect(searched?.output.startsWith('WEB_BLOCKED_URL')).toBe(false);
      expect(proxy.targets).toEqual([`${PRIVATE_GATEWAY}:${String(443)}`]);
    } finally {
      await proxy.close();
      await origin.close();
    }
  });

  it('缺省走与抓取同一套选路：端点解析到内网即拒，不发请求', async () => {
    const lookup = async () => [{ address: '10.0.0.1', family: 4 as const }];
    const tools = webToolExtension(bindingAt('https://api.deepseek.com/v1'), { lookup })(
      contextWith(),
    );
    const search = tools.find((tool) => tool.name === 'web_search');

    const result = await search?.execute({ queries: ['天气'] }, {} as ToolContext);

    expect(result?.ok).toBe(false);
    expect(result?.output.startsWith('WEB_BLOCKED_URL')).toBe(true);
  });
});

describe('审计落到本轮会话的日志', () => {
  it('工具调用一次，会话日志追加一条本包的事件', async () => {
    appended.length = 0;
    const [fetchTool] = webToolExtension(undefined)(contextWith());

    await fetchTool?.execute({ url: 'ftp://docs.test/' }, {} as ToolContext);

    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject([{ type: 'extension', extType: WEB_FETCH_EVENT }]);
  });
});

describe('每轮设置', () => {
  it('用户配置与代理环境合成一份；写坏的字段按缺省', () => {
    expect(
      webSettingsOf(
        { search: { provider: ' deepseek ', baseUrl: 7 }, fetch: { allowFakeIp: 'yes' } },
        { HTTPS_PROXY: 'http://127.0.0.1:7890' },
      ),
    ).toEqual({
      searchProvider: 'deepseek',
      allowNonDeepseekChannel: false,
      allowFakeIp: false,
      proxy: { httpProxy: undefined, httpsProxy: 'http://127.0.0.1:7890', noProxy: [] },
      proxySource: 'env',
      pacOnly: false,
    });
    expect(webSettingsOf({ fetch: { allowFakeIp: true } }, {}).allowFakeIp).toBe(true);
  });

  it('运行贡献从系统配置的 extensions 读本插件那一格，环境变量取自运行上下文', async () => {
    const config = {
      version: 1,
      extensions: { [WEB_NAMESPACE]: { fetch: { allowFakeIp: true } } },
    };
    const context = {
      workspace: {
        process: {
          docs: {
            read: async (key: string) => (key === 'config.json' ? JSON.stringify(config) : null),
          },
        },
      },
      environment: { HTTP_PROXY: 'http://127.0.0.1:7891' },
    } as unknown as PluginRunContext;

    const materialized = await webRunContribution.materialize(context);

    expect(materialized.extensions?.[WEB_NAMESPACE]).toMatchObject({
      allowFakeIp: true,
      proxy: { httpProxy: 'http://127.0.0.1:7891' },
    });
  });
});
