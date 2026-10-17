/**
 * 就绪自报（`topos-plugin-readiness-status` tasks 2.2）：只读用户级配置，判据与装不装 `web_search`
 * 是同一个函数。真配置存储，判答复的形状与原因分档，不判措辞。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext, SYSTEM_CONFIG_KEY, type ProcessContext } from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  WEB_READINESS_METHOD,
  WEB_SEARCH_CONFIRM_REQUIRED,
  WEB_SEARCH_CREDENTIAL_MISSING,
  WEB_SEARCH_INVALID_ENDPOINT,
  WEB_SEARCH_INVALID_ENDPOINT_OTHER,
  WEB_SEARCH_UNKNOWN_PROVIDER,
  WEB_SEARCH_UNSUPPORTED_CHANNEL,
  webReadinessControl,
} from '@/readiness';
import { WEB_SEARCH_MODEL_SLOT } from '@/runtime';

let home: string;
let runtime: ProcessContext;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-web-readiness-'));
  runtime = createProcessContext({ home });
});

afterEach(async () => {
  runtime.dispose();
  await rm(home, { recursive: true, force: true });
});

interface Setup {
  /** 网页搜索槽绑哪个渠道的档案；不给即不绑。 */
  readonly channelBaseUrl?: string;
  readonly search?: Readonly<Record<string, unknown>>;
  /** 无鉴权渠道（密钥为空）。 */
  readonly noAuth?: boolean;
}

async function configure(setup: Setup): Promise<void> {
  const channel = {
    id: 'c1',
    displayName: '渠道',
    protocol: 'openai-compatible',
    baseUrl: setup.channelBaseUrl ?? 'https://api.deepseek.com/v1',
    auth: setup.noAuth === true ? 'none' : 'bearer',
  };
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
  };
  await runtime.docs.write(
    SYSTEM_CONFIG_KEY,
    JSON.stringify({
      version: 2,
      models: {
        currentId: 'p1',
        bindings: setup.channelBaseUrl === undefined ? {} : { [WEB_SEARCH_MODEL_SLOT.key]: 'p1' },
        channels: [channel],
        profiles: [profile],
        channelSecrets: setup.noAuth === true ? {} : { c1: 'sk-fixture' },
      },
      workspaces: [],
      extensions: setup.search === undefined ? {} : { 'topos.web': { search: setup.search } },
    }),
  );
}

async function readiness(): Promise<unknown> {
  return webReadinessControl.handle({ home, runtime }, WEB_READINESS_METHOD, {});
}

describe('网页访问就绪自报', () => {
  it('搜索槽没绑档案 → 就绪（那句由平台按模型槽说，不重复）', async () => {
    await configure({});

    expect(await readiness()).toEqual({ ready: true });
  });

  it('绑了 DeepSeek 渠道的档案 → 就绪', async () => {
    await configure({ channelBaseUrl: 'https://api.deepseek.com/v1' });

    expect(await readiness()).toEqual({ ready: true });
  });

  it('绑了别的渠道、无覆盖 → 差一件配置（渠道不受支持那一档）', async () => {
    await configure({ channelBaseUrl: 'https://llm.test/v1' });

    expect(await readiness()).toEqual({
      ready: false,
      needsConfig: WEB_SEARCH_UNSUPPORTED_CHANNEL,
    });
  });

  it('别的渠道 + https 覆盖 + 显式确认 → 就绪（与装工具同一判据）', async () => {
    await configure({
      channelBaseUrl: 'https://llm.test/v1',
      search: { baseUrl: 'https://search.test/messages', allowNonDeepseekChannel: true },
    });

    expect(await readiness()).toEqual({ ready: true });
  });

  it('覆盖值不是 https、或点名不存在的服务商 → 差一件配置，两种原因各一句', async () => {
    await configure({
      channelBaseUrl: 'https://api.deepseek.com/v1',
      search: { baseUrl: 'http://search.test/messages' },
    });
    expect(await readiness()).toEqual({ ready: false, needsConfig: WEB_SEARCH_INVALID_ENDPOINT });

    await configure({
      channelBaseUrl: 'https://api.deepseek.com/v1',
      search: { provider: 'nope' },
    });
    expect(await readiness()).toEqual({ ready: false, needsConfig: WEB_SEARCH_UNKNOWN_PROVIDER });
  });

  it('配置页细分出的三档也上卡片：待确认、其他渠道端点无效、渠道无密钥', async () => {
    await configure({
      channelBaseUrl: 'https://llm.test/v1',
      search: { baseUrl: 'https://search.test/messages' },
    });
    expect(await readiness()).toEqual({ ready: false, needsConfig: WEB_SEARCH_CONFIRM_REQUIRED });

    await configure({
      channelBaseUrl: 'https://llm.test/v1',
      search: { baseUrl: 'http://search.test/messages' },
    });
    expect(await readiness()).toEqual({
      ready: false,
      needsConfig: WEB_SEARCH_INVALID_ENDPOINT_OTHER,
    });

    await configure({ channelBaseUrl: 'https://api.deepseek.com/v1', noAuth: true });
    expect(await readiness()).toEqual({ ready: false, needsConfig: WEB_SEARCH_CREDENTIAL_MISSING });
  });

  it('拿不到配置存储 → 抛出（平台按「不知道」处理）', async () => {
    await expect(
      webReadinessControl.handle({ home }, WEB_READINESS_METHOD, {}),
    ).rejects.toMatchObject({ code: 'PLUGIN_RUNTIME_UNAVAILABLE' });
  });

  it('清单把这个方法登记为就绪自报，且它在已声明的 control 里', async () => {
    const manifest = JSON.parse(
      await readFile(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8'),
    ) as {
      readonly toposPlugin: {
        readonly declares: {
          readonly controls: readonly string[];
          readonly readiness?: { readonly status: string };
        };
      };
    };

    expect(manifest.toposPlugin.declares.readiness).toEqual({ status: WEB_READINESS_METHOD });
    expect(manifest.toposPlugin.declares.controls).toContain(WEB_READINESS_METHOD);
  });
});
