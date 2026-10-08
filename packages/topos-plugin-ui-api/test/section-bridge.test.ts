import { describe, expect, it } from 'vitest';

import { connectPluginSurface, type PluginSurfaceEnvironment } from '@/client.js';

interface AppSide {
  readonly requests: Array<{ capability: string; input: unknown }>;
  push(data: unknown): void;
}

/** App 一侧的替身：应答所有请求成功，并能向界面推送任意帧。 */
function connected(channel: MessageChannel, ids: readonly string[]) {
  const queue = [...ids];
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage() {
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: { kind: 'topos.surface.connected', surfaceId: 'fixture-section', generation: 1 },
          ports: [channel.port1],
        } as unknown as MessageEvent),
      );
    },
  };
  const environment: PluginSurfaceEnvironment = {
    href: 'http://127.0.0.1/plugin?nonce=nonce-1&generation=1',
    parent,
    addMessageListener(next) {
      listener = next;
    },
    removeMessageListener() {
      listener = undefined;
    },
    randomId: () => queue.shift() ?? 'exhausted',
  };
  const app: AppSide = {
    requests: [],
    push(data) {
      channel.port2.postMessage(data);
    },
  };
  channel.port2.onmessage = (event) => {
    const request = event.data as { requestId: string; capability: string; input: unknown };
    app.requests.push({ capability: request.capability, input: request.input });
    channel.port2.postMessage({
      kind: 'topos.surface.response',
      requestId: request.requestId,
      outcome: { ok: true, value: { accepted: true } },
    });
  };
  return { app, environment };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('分区桥：主题订阅', () => {
  it('先登记监听再带自有订阅标识发请求，只收自己那条订阅的帧', async () => {
    const channel = new MessageChannel();
    const { app, environment } = connected(channel, ['sub-a', 'req-1']);
    const client = await connectPluginSurface('fixture-section', environment);
    const messages: unknown[] = [];
    let resyncs = 0;
    client.subscribe(
      'fixture.updates',
      (message) => messages.push(message),
      () => (resyncs += 1),
    );
    app.push({
      kind: 'topos.surface.topic',
      subscriptionId: 'sub-a',
      event: { type: 'message', seq: 1, payload: { n: 1 } },
    });
    app.push({
      kind: 'topos.surface.topic',
      subscriptionId: 'sub-other',
      event: { type: 'message', seq: 1, payload: { n: 99 } },
    });
    app.push({ kind: 'topos.surface.topic', subscriptionId: 'sub-a', event: { type: 'resync' } });
    await settle();

    expect(app.requests[0]).toEqual({
      capability: 'topic.subscribe',
      input: { subscriptionId: 'sub-a', topic: 'fixture.updates' },
    });
    expect(messages).toEqual([{ seq: 1, payload: { n: 1 } }]);
    expect(resyncs).toBe(1);
    client.close();
    channel.port2.close();
  });

  it('退订后发 topic.unsubscribe，此后到达的帧不再投给监听', async () => {
    const channel = new MessageChannel();
    const { app, environment } = connected(channel, ['sub-a', 'req-1', 'req-2']);
    const client = await connectPluginSurface('fixture-section', environment);
    const messages: unknown[] = [];
    const dispose = client.subscribe(
      'fixture.updates',
      (message) => messages.push(message),
      () => undefined,
    );
    await settle();
    dispose();
    app.push({
      kind: 'topos.surface.topic',
      subscriptionId: 'sub-a',
      event: { type: 'message', seq: 1, payload: {} },
    });
    await settle();

    expect(app.requests.map((request) => request.capability)).toEqual([
      'topic.subscribe',
      'topic.unsubscribe',
    ]);
    expect(app.requests[1]?.input).toEqual({ subscriptionId: 'sub-a' });
    expect(messages).toEqual([]);
    client.close();
    channel.port2.close();
  });

  it('订阅被拒时交给错误回调并撤掉监听', async () => {
    const channel = new MessageChannel();
    const { app, environment } = connected(channel, ['sub-a', 'req-1']);
    channel.port2.onmessage = (event) => {
      const request = event.data as { requestId: string };
      channel.port2.postMessage({
        kind: 'topos.surface.response',
        requestId: request.requestId,
        outcome: { ok: false, code: 'PLUGIN_SURFACE_REQUEST_FAILED', message: '不可用' },
      });
    };
    const client = await connectPluginSurface('fixture-section', environment);
    const errors: Error[] = [];
    const messages: unknown[] = [];
    client.subscribe(
      'fixture.undeclared',
      (message) => messages.push(message),
      () => undefined,
      (error) => errors.push(error),
    );
    await settle();
    app.push({
      kind: 'topos.surface.topic',
      subscriptionId: 'sub-a',
      event: { type: 'message', seq: 1, payload: {} },
    });
    await settle();

    expect(errors.map((error) => error.message)).toEqual(['不可用']);
    expect(messages).toEqual([]);
    client.close();
    channel.port2.close();
  });
});

describe('分区桥：摘要上报', () => {
  it('高度、计数与有无内容经 surface.report 交给 App', async () => {
    const channel = new MessageChannel();
    const { app, environment } = connected(channel, ['req-1']);
    const client = await connectPluginSurface('fixture-section', environment);

    await client.report({ height: 132, count: 2, active: true });

    expect(app.requests).toEqual([
      { capability: 'surface.report', input: { height: 132, count: 2, active: true } },
    ]);
    client.close();
    channel.port2.close();
  });
});
