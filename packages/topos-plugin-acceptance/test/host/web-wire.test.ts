/**
 * **接线**：网页访问那一块从桌面组合根一路走到模型看得见的地方
 * （`openspec/changes/topos-prompt-hygiene-and-web-access` tasks 5.7）。
 *
 * 判据落在**传输层收到的那一次请求**的工具表上：
 *
 *  - 没为网页搜索指派档案：只有 `web_fetch`（抓取不需要服务商）；
 *  - 指派了 DeepSeek 渠道的档案：两件都有；
 *  - 指派了别的渠道、又没配搜索端点：只有 `web_fetch`——装一件问了必然失败的
 *    `web_search`，模型会换着词反复重试直到把步数耗光；
 *  - 能力块停用：一件都没有。
 *
 * 系统提示词里一个字都不提这两件工具：本包不贡献提示词节。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { WEB_SEARCH_MODEL_SLOT } from '@topos/plugin-web';

import { ToposHost } from '@/host.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { assignModel, openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const SESSION = 's-web';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-web']));
});

afterAll(async () => {
  await plugins.dispose();
});

interface Configured {
  /** 网页搜索槽指派给哪个档案：`deepseek` 是 DeepSeek 渠道，`other` 是别的渠道。 */
  readonly search?: 'deepseek' | 'other';
  readonly disabled?: readonly string[];
}

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function untilIdle(host: ToposHost, sessionId: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (
        envelope.type === 'status' &&
        envelope.sessionId === sessionId &&
        envelope.phase === 'idle'
      ) {
        stop();
        resolve();
      }
    });
  });
}

async function requestSeenByModel(configured: Configured): Promise<TransportRequest | undefined> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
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
      if (configured.search !== undefined) {
        await assignModel(
          host,
          WEB_SEARCH_MODEL_SLOT.key,
          configured.search === 'deepseek' ? 'ds' : 'p1',
        );
      }
      if (configured.disabled !== undefined) {
        await writeDisabledCapabilities(host.process.docs, new Set(configured.disabled));
      }
      await openWorkspace(host);
      await host.createSession(SESSION, 'w1');
      await host.submit(SESSION, '查一下资料', 'workspace-write');
      await untilIdle(host, SESSION);
    },
    {
      transport,
      pluginContributions: plugins.host.registry,
      pluginCatalog: plugins.host.catalog,
    },
  );
  return transport.requests[0];
}

function webTools(request: TransportRequest | undefined): readonly string[] {
  return (request?.tools ?? []).map((tool) => tool.name).filter((name) => name.startsWith('web_'));
}

function systemText(request: TransportRequest | undefined): string {
  return JSON.stringify(request?.messages.find((message) => message.role === 'system') ?? {});
}

describe('桌面组合根装网页访问', () => {
  it('没指派搜索档案：只有 web_fetch，系统提示词不提这两件工具', async () => {
    const request = await requestSeenByModel({});

    expect(webTools(request)).toEqual(['web_fetch']);
    expect(systemText(request).includes('web_fetch')).toBe(false);
    expect(systemText(request).includes('web_search')).toBe(false);
  });

  it('指派了 DeepSeek 渠道的档案：两件都在', async () => {
    const request = await requestSeenByModel({ search: 'deepseek' });

    expect(webTools(request)).toEqual(['web_fetch', 'web_search']);
  });

  it('指派了推不出搜索端点的渠道：不装 web_search', async () => {
    const request = await requestSeenByModel({ search: 'other' });

    expect(webTools(request)).toEqual(['web_fetch']);
  });

  it('能力块停用：一件都没有', async () => {
    const request = await requestSeenByModel({ search: 'deepseek', disabled: ['web'] });

    // 防空头支票：这一轮真的发出了请求，不是整个运行崩了导致工具表为空。
    expect(request).not.toBeUndefined();
    expect(webTools(request)).toEqual([]);
  });
});
