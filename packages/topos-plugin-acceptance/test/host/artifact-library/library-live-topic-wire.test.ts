/**
 * **Wire**：「我的文件」的实时补行穿过真 Host、真 Artifact 插件与 App 的平台主题桥。
 *
 * 硬切 C3c 把这一页迁进 owner 的隔离界面时删掉了 App 按发布帧补行的那条路，页面于是只在
 * 打开与切筛选时列一次。恢复走 G5 主题订阅：界面用真的 `@topos/plugin-ui-api` 客户端订
 * 清单声明的 `artifact.library.changed`，经 App 的端口绑定、主题桥与主题客户端打到 Host 的
 * 主题会话与插件贡献的主题。一次真实运行收录到文件即投到界面；插件撤销后订阅收口，之后的
 * 运行不再投递，重新订阅被拒。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport } from '@topos/core';
import { pluginCatalogRowsOf } from '@topos/app/plugin-catalog';
import { bindSurfacePort, isChannelRequest, performChannelRequest } from '@topos/app/surface-port';
import { createSurfaceTopicBridge } from '@topos/app/surface-topics';
import { createPluginTopicClient } from '@topos/app/plugin-topic-client';
import { parseSurfacePlatformRequest } from '@topos/plugin-contract';
import { connectPluginSurface, type PluginSurfaceTopicMessage } from '@topos/plugin-ui-api';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginTopicSession } from '@/plugin-topic-session.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'library-live-topic';
const TOPIC = 'artifact.library.changed';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

type Turn =
  | { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }
  | { readonly text: string };

/** 两次运行各写一份交付文件：第一次插件在场，第二次插件已撤销。 */
const TURNS: readonly Turn[] = [
  { tool: 'Write', input: { path: 'out/report.md', contents: '第一版' } },
  { text: '写好了' },
  { tool: 'Write', input: { path: 'out/later.md', contents: '撤销之后' } },
  { text: '又写了一份' },
];

function scriptedTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'library-live-topic',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      const current = TURNS[turn] ?? { text: '结束' };
      const callId = `call-${String(turn)}`;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(turn)}` };
      if ('tool' in current) {
        yield { type: 'tool_call_start', callId, name: current.tool };
        yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(current.input) };
        yield { type: 'tool_call_end', callId };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: current.text };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runToIdle(host: ToposHost, prompt: string): Promise<void> {
  let running = false;
  let settle!: (error?: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (error) => (error === undefined ? resolve() : reject(error));
  });
  const listener = (envelope: AgentEnvelope): void => {
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      settle();
    } else if (running && envelope.phase === 'error') {
      settle(new Error('运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  try {
    host.attach(listener, SESSION_ID);
    await Promise.all([host.submit(SESSION_ID, prompt, 'workspace-write'), done]);
  } finally {
    stop();
  }
}

async function until(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 10_000) {
      throw new Error('等待条件超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

class TestPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  peer?: TestPort;
  postMessage(data: unknown): void {
    queueMicrotask(() => this.peer?.onmessage?.({ data } as MessageEvent));
  }
  start(): void {}
  close(): void {
    this.onmessage = null;
  }
}

/** App 一侧：主题客户端接 Host 主题会话，端口绑定与主题桥的身份取目录里那张 route 界面。 */
async function mountLibrarySurface(host: ToposHost) {
  const session = createPluginTopicSession(host, (frame) => {
    client.handle(JSON.parse(JSON.stringify(frame)));
  });
  const client = createPluginTopicClient((body) => {
    session.handle(JSON.parse(JSON.stringify(body)));
  });
  const listed = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.list',
    params: {},
  });
  const surface = pluginCatalogRowsOf('result' in listed ? listed.result : undefined)
    .flatMap((row) => row.surfaces)
    .find((one) => one.id === 'library');
  if (surface === undefined) {
    throw new Error('目录里没有「我的文件」界面。');
  }
  const appPort = new TestPort();
  const surfacePort = new TestPort();
  appPort.peer = surfacePort;
  surfacePort.peer = appPort;
  const topics = createSurfaceTopicBridge({
    pluginId: surface.pluginId,
    topics: surface.topics,
    source: () => ({ openPluginTopic: (request) => client.open(request) }),
    post: (push) => appPort.postMessage(push),
  });
  const opened: string[] = [];
  const dispose = bindSurfacePort(
    appPort as unknown as MessagePort,
    async (request) => {
      const parsed = parseSurfacePlatformRequest(request.capability, request.input);
      if (parsed === null || !isChannelRequest(parsed)) {
        throw new Error('夹具只演主题。');
      }
      const result = await performChannelRequest({ topics, report: () => undefined }, parsed);
      opened.push(request.capability);
      return result;
    },
    () => topics.dispose(),
  );
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage() {
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: { kind: 'topos.surface.connected', surfaceId: surface.id, generation: 1 },
          ports: [surfacePort],
        } as unknown as MessageEvent),
      );
    },
  };
  let ids = 0;
  const surfaceClient = await connectPluginSurface(surface.id, {
    href: 'http://127.0.0.1/plugin-surface/opaque/dist/surface-app/index.html?nonce=n&generation=1',
    parent,
    addMessageListener: (next) => {
      listener = next;
    },
    removeMessageListener: () => {
      listener = undefined;
    },
    randomId: () => `id-${String((ids += 1))}`,
  });
  return {
    surface,
    surfaceClient,
    opened,
    async close() {
      surfaceClient.close();
      dispose();
      client.disconnect();
      await session.close();
    },
  };
}

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-artifact']));
});

afterAll(async () => {
  await plugins?.dispose();
});

describe('「我的文件」经主题桥实时补行：真 Host + 真 Artifact', () => {
  it('运行收录到文件即投到界面；撤销插件后不再投递，重新订阅被拒', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession(SESSION_ID, 'w1');
        const mounted = await mountLibrarySurface(host);
        expect(mounted.surface.topics).toEqual([TOPIC, 'artifact.collab.changed']);

        const messages: PluginSurfaceTopicMessage[] = [];
        let resyncs = 0;
        mounted.surfaceClient.subscribe(
          TOPIC,
          (message) => messages.push(message),
          () => {
            resyncs += 1;
          },
        );
        await until(() => mounted.opened.includes('topic.subscribe'));

        await runToIdle(host, '写一份报告');
        await until(() => messages.length > 0);
        expect(messages[0]?.payload).toEqual({ workspaceId: 'w1' });

        const delivered = messages.length;
        await plugins.host.revoke();
        await until(() => resyncs > 0);
        await runToIdle(host, '再写一份');
        expect(messages).toHaveLength(delivered);

        const errors: Error[] = [];
        mounted.surfaceClient.subscribe(
          TOPIC,
          () => undefined,
          () => undefined,
          (error) => errors.push(error),
        );
        await until(() => errors.length === 1);
        await mounted.close();
      },
      {
        transport: scriptedTransport(),
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
        pluginActivationControl: plugins.host,
      },
    );
  }, 60_000);
});
