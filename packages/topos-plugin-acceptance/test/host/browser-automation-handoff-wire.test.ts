/**
 * **接线**：浏览器自动化的接管动作从宿主提交入口一路走到宿主发出的提问卡，经宿主应答回到工具，
 * 工具再把新快照交回模型（本 change `research/p3-plan.md` §6 PB3 的 Wire）。
 *
 * 插件从发行策略的真实目录装配（与桌面端同一条路）；模型是假的：第一轮打开本机静态页，第二轮
 * 对拿到的标签页发起接管，第三轮收尾。浏览器是本机 Chrome / Chromium，资料目录在测试数据根下。
 * 本机找不到浏览器时（插件的就绪自报答未就绪）跳过。
 *
 * 判据：提问卡出现在宿主的待答名单里、指向本插件的接管卡界面并带站点；作答「已完成」后，模型
 * 下一轮收到的工具结果里有页面的新内容。审批卡（首次访问站点）由用例按「允许一次」作答。
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { startFilesystemPluginRuntimeHost, type PluginRuntimeHost } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import {
  stageOfficialPluginCatalog,
  type OfficialPluginCatalogFixture,
} from '../fixtures/official-plugin-runtime.js';

const PACKAGE = '@topos/plugin-browser-automation';
const TOOL = 'browser_automation';
const SESSION = 's-handoff';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const PAGE = '<!doctype html><title>Sign in</title><h1>handoff-wire-page</h1>';

let staged: OfficialPluginCatalogFixture | undefined;
let plugins: PluginRuntimeHost | undefined;
let server: http.Server | undefined;
let origin: string;

beforeAll(async () => {
  // 本插件清单缺省不启用（桌面端由偏好表打开）；目录运行时这一层按「已启用」装配它。
  staged = await stageOfficialPluginCatalog(new Set([PACKAGE]));
  plugins = await startFilesystemPluginRuntimeHost({
    bundledRoot: staged.root,
    enabled: () => true,
  });
  expect(plugins.catalog.map((entry) => entry.state)).toEqual(['active']);
  const site = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE);
  });
  server = site;
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${String((site.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) =>
    server === undefined ? resolve() : server.close(() => resolve()),
  );
  await plugins?.revoke();
  await staged?.dispose();
});

function toolCall(callId: string, input: unknown): ModelStreamChunk[] {
  return [
    { type: 'tool_call_start', callId, name: TOOL },
    { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'tool_use' },
  ];
}

/** 第一轮打开页面，第二轮对上一轮结果里的标签页发起接管，第三轮收尾。 */
function scriptedTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'handoff-wire',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (requests.length === 1) {
        yield* toolCall('c1', { action: 'open', url: `${origin}/login` });
      } else if (requests.length === 2) {
        const tabId = /tab: (\S+?)\\n/u.exec(JSON.stringify(request.messages))?.[1] ?? 'none';
        yield* toolCall('c2', { action: 'handoff', tabId, reason: 'Sign in to continue.' });
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function pluginCall(host: ToposHost, method: string): Promise<unknown> {
  const result = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: PACKAGE, method, params: {} },
  });
  if ('error' in result) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.result;
}

function untilIdle(host: ToposHost, sessionId: string): Promise<void> {
  return new Promise<void>((resolve) => {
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

type Pending = ReturnType<ToposHost['requests']['list']>[number];

/** 审批卡一律允许一次；提问卡记下并答「已完成」。直到这一轮收尾。 */
async function answerUntilIdle(host: ToposHost, idle: Promise<void>): Promise<Pending[]> {
  let done = false;
  void idle.then(() => {
    done = true;
  });
  const asked: Pending[] = [];
  const answered = new Set<string>();
  while (!done) {
    for (const pending of host.requests.list(SESSION)) {
      if (answered.has(pending.id)) {
        continue;
      }
      answered.add(pending.id);
      const request = pending.request as { type: string; candidates?: { id: string }[] };
      if (request.type === 'permission') {
        const candidateId = request.candidates?.[0]?.id;
        host.answerRequest(SESSION, pending.id, {
          type: 'permission',
          decision: 'allowed-once',
          ...(candidateId === undefined ? {} : { candidateId }),
        });
      } else {
        asked.push(pending);
        host.answerRequest(SESSION, pending.id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'done',
        });
      }
    }
    // 轮询间隔，不是等待判据：判据是这一轮回到空闲。
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return asked;
}

describe('主运行里的接管：从宿主提交入口到提问卡再回到工具', () => {
  it('假模型发起接管 → 宿主出一张指向接管卡的提问；答「已完成」后模型收到页面的新快照', async (context) => {
    const transport = scriptedTransport();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        const readiness = (await pluginCall(host, 'browser-automation.readiness')) as {
          ready: boolean;
        };
        if (!readiness.ready) {
          console.warn('跳过接管 Wire：本机没有找到可用的 Chrome 或 Chromium。');
          context.skip();
        }
        await host.createSession(SESSION, 'w1');
        const idle = untilIdle(host, SESSION);
        await host.submit(SESSION, '登录后继续', 'workspace-write');
        const asked = await answerUntilIdle(host, idle);

        expect(asked).toHaveLength(1);
        expect(asked[0]?.request).toMatchObject({
          type: 'input',
          configuration: {
            pluginId: PACKAGE,
            surfaceId: 'browser-automation-handoff',
            payload: { site: origin, reason: 'Sign in to continue.' },
          },
        });
        expect(transport.requests).toHaveLength(3);
        const lastSeen = JSON.stringify(transport.requests[2]?.messages);
        expect(lastSeen).toContain('handoff-wire-page');
        expect(lastSeen).not.toContain('BROWSER_HANDOFF_');
      },
      {
        transport,
        pluginCatalog: plugins?.catalog ?? [],
        ...(plugins === undefined ? {} : { pluginContributions: plugins.registry }),
      },
    );
  }, 120_000);
});
