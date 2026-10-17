/**
 * 配置页 control（spec R1、R2）：真配置存储，判落盘内容、答复形状与状态分档，不判措辞。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createProcessContext,
  readSystemConfig,
  SYSTEM_CONFIG_KEY,
  type ProcessContext,
} from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WEB_SEARCH_MODEL_SLOT } from '@/runtime';
import {
  WEB_SETTINGS_READ_METHOD,
  WEB_SETTINGS_RESET_PROVIDER_METHOD,
  WEB_SETTINGS_SAVE_METHOD,
  webSettingsResultOf,
  type WebSettingsSaveResult,
} from '@/settings-contract';
import { createWebSettingsHandler, webSettingsControl } from '@/settings-control';

const SECRET = 'sk-fixture-secret';
let home: string;
let runtime: ProcessContext;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-web-settings-'));
  runtime = createProcessContext({ home });
});

afterEach(async () => {
  runtime.dispose();
  await rm(home, { recursive: true, force: true });
});

interface Setup {
  readonly channelBaseUrl?: string;
  readonly web?: Readonly<Record<string, unknown>>;
  readonly other?: Readonly<Record<string, unknown>>;
}

async function configure(setup: Setup): Promise<void> {
  await runtime.docs.write(
    SYSTEM_CONFIG_KEY,
    JSON.stringify({
      version: 2,
      models: {
        currentId: 'p1',
        bindings: setup.channelBaseUrl === undefined ? {} : { [WEB_SEARCH_MODEL_SLOT.key]: 'p1' },
        channels: [
          {
            id: 'c1',
            displayName: '搜索渠道',
            protocol: 'openai-compatible',
            baseUrl: setup.channelBaseUrl ?? 'https://api.deepseek.com/v1',
            auth: 'bearer',
          },
        ],
        profiles: [
          {
            id: 'p1',
            channelId: 'c1',
            displayName: '搜索档案',
            remoteModelId: 'deepseek-chat',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            fillUsage: [],
          },
        ],
        channelSecrets: { c1: SECRET },
      },
      workspaces: [],
      extensions: {
        ...(setup.other ?? {}),
        ...(setup.web === undefined ? {} : { 'topos.web': setup.web }),
      },
    }),
  );
}

const handle = createWebSettingsHandler({ platform: 'linux' });

async function call(
  method: string,
  params: Record<string, unknown> = {},
  environment: Readonly<Record<string, string>> = {},
): Promise<WebSettingsSaveResult> {
  return handle({ home, runtime, environment }, method, params);
}

async function webSection(): Promise<unknown> {
  return (await readSystemConfig(runtime.docs)).extensions?.['topos.web'];
}

const FORM = {
  endpoint: null,
  allowOtherChannel: false,
  proxy: null,
  noProxy: [],
  allowFakeIp: false,
};

describe('读取', () => {
  it('缺省：DeepSeek 档案可用、直连，答复里带档案与渠道的显示名与端点主机', async () => {
    await configure({ channelBaseUrl: 'https://api.deepseek.com/v1' });

    const view = await call(WEB_SETTINGS_READ_METHOD);

    expect(view.search).toEqual({
      kind: 'ready-default',
      profileName: '搜索档案',
      channelName: '搜索渠道',
      endpointHost: 'api.deepseek.com',
      deepSeekChannel: true,
    });
    expect(view.network).toEqual({ kind: 'direct' });
    expect(view.form).toEqual(FORM);
  });

  it('答复里没有任何密钥，也没有未脱敏的代理口令', async () => {
    await configure({
      channelBaseUrl: 'https://api.deepseek.com/v1',
      web: { proxy: 'http://user:proxy-pass@127.0.0.1:7890' },
    });

    const text = JSON.stringify(await call(WEB_SETTINGS_READ_METHOD));

    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('proxy-pass');
  });

  it('未指定档案 → unbound；环境变量给的代理 → env 档（与运行贡献同一份环境）', async () => {
    await configure({});

    const view = await call(WEB_SETTINGS_READ_METHOD, {}, { HTTPS_PROXY: 'http://127.0.0.1:3128' });

    expect([view.search.kind, view.network.kind]).toEqual(['unbound', 'env']);
  });

  it('线上答复经界面解码后原样还原', async () => {
    await configure({
      channelBaseUrl: 'https://llm.test/v1',
      web: { search: { baseUrl: 'https://s.test/m' } },
    });

    const view = await call(WEB_SETTINGS_READ_METHOD);

    expect(webSettingsResultOf(JSON.parse(JSON.stringify(view)))).toEqual(view);
    expect(view.search.kind).toBe('confirm-required');
  });
});

describe('保存', () => {
  it('只写本插件命名空间，其余命名空间与 search.provider 不变', async () => {
    await configure({
      channelBaseUrl: 'https://api.deepseek.com/v1',
      web: { search: { provider: 'deepseek' } },
      other: { 'topos.other': { keep: true } },
    });

    await call(WEB_SETTINGS_SAVE_METHOD, {
      endpoint: 'https://s.test/m',
      proxy: 'http://127.0.0.1:7890',
      noProxy: ['.Edu.cn', ' '],
      allowFakeIp: true,
      allowOtherChannel: false,
    });

    const config = await readSystemConfig(runtime.docs);
    expect(config.extensions?.['topos.other']).toEqual({ keep: true });
    expect(config.extensions?.['topos.web']).toEqual({
      proxy: { url: 'http://127.0.0.1:7890', noProxy: ['.edu.cn'] },
      search: { provider: 'deepseek', baseUrl: 'https://s.test/m' },
      fetch: { allowFakeIp: true },
    });
  });

  it('代理地址仍是脱敏值（用户没改）时保留原值', async () => {
    await configure({ web: { proxy: 'http://user:pw@127.0.0.1:7890' } });
    const read = await call(WEB_SETTINGS_READ_METHOD);

    await call(WEB_SETTINGS_SAVE_METHOD, { ...read.form, allowFakeIp: true });

    expect(await webSection()).toEqual({
      proxy: 'http://user:pw@127.0.0.1:7890',
      fetch: { allowFakeIp: true },
    });
  });

  it('只改了主机或端口、口令处仍是脱敏符号：接回原口令', async () => {
    await configure({ web: { proxy: 'http://user:pw@127.0.0.1:7890' } });

    await call(WEB_SETTINGS_SAVE_METHOD, { ...FORM, proxy: 'http://***@127.0.0.1:7891' });

    expect(await webSection()).toEqual({ proxy: 'http://user:pw@127.0.0.1:7891' });
  });

  it('任一项校验不过 → 整页不落盘，逐项标出问题', async () => {
    await configure({ web: { fetch: { allowFakeIp: true } } });

    const result = await call(WEB_SETTINGS_SAVE_METHOD, {
      endpoint: 'http://s.test/m',
      proxy: '127.0.0.1:7890',
      allowFakeIp: false,
    });
    const withoutProxy = await call(WEB_SETTINGS_SAVE_METHOD, { noProxy: ['.edu.cn'] });

    expect(result.rejected).toEqual({ endpoint: 'endpoint-not-https', proxy: 'proxy-not-http' });
    expect(withoutProxy.rejected).toEqual({ noProxy: 'no-proxy-without-proxy' });
    expect(await webSection()).toEqual({ fetch: { allowFakeIp: true } });
  });

  it('清空各项即删键；命名空间空了一起删', async () => {
    await configure({
      web: {
        proxy: 'http://127.0.0.1:7890',
        search: { baseUrl: 'https://s.test/m', allowNonDeepseekChannel: true },
        fetch: { allowFakeIp: true },
      },
    });

    const view = await call(WEB_SETTINGS_SAVE_METHOD, { ...FORM, endpoint: '  ' });

    expect(await webSection()).toBeUndefined();
    expect(view.rejected).toBeUndefined();
    expect(view.form).toEqual(FORM);
  });

  it('保存后状态按新值重读', async () => {
    await configure({
      channelBaseUrl: 'https://llm.test/v1',
      web: { search: { baseUrl: 'https://s.test/m' } },
    });

    const view = await call(WEB_SETTINGS_SAVE_METHOD, {
      ...FORM,
      endpoint: 'https://s.test/m',
      allowOtherChannel: true,
    });

    expect([view.search.kind, view.search.endpointHost]).toEqual(['ready-other-channel', 's.test']);
  });

  it('参数类型不对 → INVALID_PARAMS，不落盘', async () => {
    await configure({});

    for (const params of [{ proxy: 1 }, { allowFakeIp: 'yes' }, { noProxy: 'a,b' }]) {
      await expect(call(WEB_SETTINGS_SAVE_METHOD, params)).rejects.toMatchObject({
        code: 'INVALID_PARAMS',
      });
    }
    expect(await webSection()).toBeUndefined();
  });
});

describe('恢复默认搜索服务与其他', () => {
  it('删掉不认识的服务商，状态回到可用', async () => {
    await configure({
      channelBaseUrl: 'https://api.deepseek.com/v1',
      web: { search: { provider: 'nope' } },
    });
    expect((await call(WEB_SETTINGS_READ_METHOD)).search.kind).toBe('provider-unknown');

    const view = await call(WEB_SETTINGS_RESET_PROVIDER_METHOD);

    expect(view.search.kind).toBe('ready-default');
    expect(await webSection()).toBeUndefined();
  });

  it('不认识的方法与缺配置存储各有明确的错误码', async () => {
    await configure({});

    await expect(call('web.settings.nope')).rejects.toMatchObject({ code: 'METHOD_NOT_FOUND' });
    await expect(
      webSettingsControl.handle({ home }, WEB_SETTINGS_READ_METHOD, {}),
    ).rejects.toMatchObject({ code: 'WEB_SETTINGS_UNAVAILABLE' });
  });

  it('调用已中止时不落盘', async () => {
    await configure({});
    const controller = new AbortController();
    controller.abort();

    await expect(
      handle({ home, runtime, signal: controller.signal }, WEB_SETTINGS_SAVE_METHOD, {
        allowFakeIp: true,
      }),
    ).rejects.toBeDefined();
    expect(await webSection()).toBeUndefined();
  });
});
