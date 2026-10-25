import { describe, expect, it } from 'vitest';

import { openHostBridge } from '@/platform/host/host-bridge.js';

class TopicSocket {
  static instances: TopicSocket[] = [];
  readonly sent: unknown[] = [];
  failSends = false;
  private readonly handlers: Record<string, Array<(event: { data?: unknown }) => void>> = {
    open: [],
    message: [],
    error: [],
    close: [],
  };

  constructor(readonly url: string) {
    TopicSocket.instances.push(this);
    queueMicrotask(() => {
      this.fire('open');
    });
  }

  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
    (this.handlers[type] ?? []).push(listener);
  }

  send(text: string): void {
    if (this.failSends) {
      throw new Error('send failed');
    }
    this.sent.push(JSON.parse(text) as unknown);
  }

  close(): void {
    this.fire('close');
  }

  emit(body: unknown): void {
    this.fire('message', { data: JSON.stringify(body) });
  }

  fire(type: string, event: { data?: unknown } = {}): void {
    for (const listener of this.handlers[type] ?? []) {
      listener(event);
    }
  }
}

class SilentCloseSocket extends TopicSocket {
  override close(): void {
    return undefined;
  }
}

function topicRequestOf(value: unknown): { readonly requestId: string } {
  return value as { readonly requestId: string };
}

function recordType(value: unknown): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, 'type') : undefined;
}

function openFrame(requestId: string, subscriptionId: string, topicOwner = 'publisher'): object {
  return {
    type: 'plugin-subscription-opened',
    requestId,
    subscriptionId,
    plugin: { id: topicOwner, version: '1.0.0', generation: 4 },
  };
}

function deliveryFrame(subscriptionId: string, topic: string, deliveryId: number): object {
  return {
    type: 'plugin-topic',
    subscriptionId,
    pluginId: 'publisher',
    topic,
    generation: 4,
    deliveryId,
    cursor: `c${String(deliveryId)}`,
    payload: { deliveryId },
  };
}

function endpoint(): { port: number; mintTicket: () => Promise<string> } {
  return { port: 9, mintTicket: async () => 'ticket' };
}

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('宿主桥插件主题', () => {
  it('尚未打开的订阅可按请求编号取消，释放宿主额度', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const abort = new AbortController();
    const opening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'tasks.changed',
      listener: () => undefined,
      signal: abort.signal,
    });
    const requestId = topicRequestOf(agent.sent[0]).requestId;

    abort.abort();
    await expect(opening).rejects.toThrow();
    expect(agent.sent.at(-1)).toEqual({ type: 'plugin-unsubscribe', requestId });
    bridge.close();
  });

  it('并发订阅按 requestId 结算，乱序的普通信封仍交给原监听器', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const seen: string[] = [];
    bridge.subscribe((envelope) => {
      seen.push(envelope.type);
    });

    const first = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'first.changed',
      listener: () => undefined,
    });
    const second = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'second.changed',
      listener: () => undefined,
    });
    const firstRequest = topicRequestOf(agent.sent[0]);
    const secondRequest = topicRequestOf(agent.sent[1]);

    agent.emit({ type: 'catalog', change: 'installed' });
    agent.emit({
      type: 'plugin-subscription-opened',
      requestId: secondRequest.requestId,
      subscriptionId: 's2',
      plugin: { id: 'publisher', version: '1.0.0', generation: 2 },
    });
    agent.emit({
      type: 'plugin-subscription-opened',
      requestId: firstRequest.requestId,
      subscriptionId: 's1',
      plugin: { id: 'publisher', version: '1.0.0', generation: 2 },
    });

    expect([(await first).plugin.topic, (await second).plugin.topic, seen]).toEqual([
      'first.changed',
      'second.changed',
      ['catalog'],
    ]);
  });

  it('同一订阅严格串行交给异步监听器，并只在每次处理完成后确认对应投递', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const firstDone = deferred();
    const secondDone = deferred();
    const seen: string[] = [];
    const opening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'tasks.changed',
      listener: ({ cursor }) => {
        seen.push(cursor);
        return cursor === 'c1' ? firstDone.promise : secondDone.promise;
      },
    });
    const request = topicRequestOf(agent.sent[0]);
    agent.emit({
      type: 'plugin-subscription-opened',
      requestId: request.requestId,
      subscriptionId: 's1',
      plugin: { id: 'publisher', version: '1.0.0', generation: 4 },
    });
    await opening;

    for (const [deliveryId, cursor] of [
      [1, 'c1'],
      [2, 'c2'],
    ] as const) {
      agent.emit({
        type: 'plugin-topic',
        subscriptionId: 's1',
        pluginId: 'publisher',
        topic: 'tasks.changed',
        generation: 4,
        deliveryId,
        cursor,
        payload: { deliveryId },
      });
    }
    await flushMicrotasks();
    expect([seen, agent.sent.slice(1)]).toEqual([['c1'], []]);

    firstDone.resolve();
    await flushMicrotasks();
    expect([seen, agent.sent.slice(1)]).toEqual([
      ['c1', 'c2'],
      [{ type: 'plugin-topic-ack', subscriptionId: 's1', through: 1 }],
    ]);

    secondDone.resolve();
    await flushMicrotasks();
    expect(agent.sent.slice(1)).toEqual([
      { type: 'plugin-topic-ack', subscriptionId: 's1', through: 1 },
      { type: 'plugin-topic-ack', subscriptionId: 's1', through: 2 },
    ]);
  });

  it('监听器失败只取消自己的订阅，不阻断同一连接上的其它订阅', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const failedOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'failed.changed',
      listener: async () => Promise.reject(new Error('consumer failed')),
    });
    const healthyOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'healthy.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'failed'));
    agent.emit(openFrame(topicRequestOf(agent.sent[1]).requestId, 'healthy'));
    const failed = await failedOpening;
    await healthyOpening;

    agent.emit(deliveryFrame('failed', 'failed.changed', 1));
    agent.emit(deliveryFrame('healthy', 'healthy.changed', 1));
    await flushMicrotasks();

    expect(await failed.closed).toEqual({
      code: 'LISTENER_FAILED',
      message: '订阅监听器未能处理本次更新，订阅已结束。',
    });
    expect(agent.sent.slice(2)).toHaveLength(2);
    expect(agent.sent.slice(2)).toEqual(
      expect.arrayContaining([
        { type: 'plugin-unsubscribe', subscriptionId: 'failed' },
        { type: 'plugin-topic-ack', subscriptionId: 'healthy', through: 1 },
      ]),
    );
  });

  it('服务端关闭帧结算对应订阅，客户端重复关闭只发送一次取消', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const remoteOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'remote.changed',
      listener: () => undefined,
    });
    const localOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'local.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'remote'));
    agent.emit(openFrame(topicRequestOf(agent.sent[1]).requestId, 'local'));
    const remote = await remoteOpening;
    const local = await localOpening;

    agent.emit({
      type: 'plugin-subscription-closed',
      subscriptionId: 'remote',
      code: 'PLUGIN_DISABLED',
      message: '插件已停用',
    });
    local.close();
    local.close();

    expect([await remote.closed, await local.closed]).toEqual([
      { code: 'PLUGIN_DISABLED', message: '插件已停用' },
      { code: 'CLIENT_CLOSED', message: '订阅已由客户端关闭。' },
    ]);
    expect(agent.sent.slice(2)).toEqual([{ type: 'plugin-unsubscribe', subscriptionId: 'local' }]);
  });

  it('连接断开时拒绝尚未建立的订阅，并取消已经建立的订阅', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const activeOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'active.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'active'));
    const active = await activeOpening;
    const pending = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'pending.changed',
      listener: () => undefined,
    });

    agent.fire('close');

    await expect(pending).rejects.toThrow('连接已断开');
    expect(await active.closed).toEqual({
      code: 'CONNECTION_CLOSED',
      message: '与后台服务的连接已断开，本次订阅已结束。应用会自动重连，请稍后重试。',
    });
  });

  it('已知类型的畸形帧会关闭主题客户端，不把活动订阅永久悬挂', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const opening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'active.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'active'));
    const active = await opening;

    agent.emit({ type: 'plugin-topic', subscriptionId: 'active', deliveryId: 'invalid' });

    await expect(active.closed).resolves.toEqual({
      code: 'CONNECTION_CLOSED',
      message: '与后台服务的连接已断开，本次订阅已结束。应用会自动重连，请稍后重试。',
    });
    await expect(
      bridge.openPluginTopic!({
        pluginId: 'publisher',
        topic: 'later.changed',
        listener: () => undefined,
      }),
    ).rejects.toThrow('无效的插件更新协议帧');
  });

  it('拒绝 owner 不一致或重复 subscriptionId 的建立帧，并主动退订服务端流', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const wrongOwner = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'wrong.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'wrong', 'another-plugin'));
    await expect(wrongOwner).rejects.toThrow('与请求不一致');

    const firstOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'first.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent.at(-1)).requestId, 'duplicate'));
    await firstOpening;
    const duplicateOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'second.changed',
      listener: () => undefined,
    });
    const duplicateRequestId = topicRequestOf(agent.sent.at(-1)).requestId;
    agent.emit(openFrame(duplicateRequestId, 'duplicate'));
    await expect(duplicateOpening).rejects.toThrow('与请求不一致');
    agent.emit(deliveryFrame('duplicate', 'first.changed', 1));
    await flushMicrotasks();

    expect(agent.sent.filter((frame) => recordType(frame) === 'plugin-unsubscribe')).toEqual([
      { type: 'plugin-unsubscribe', subscriptionId: 'wrong' },
      { type: 'plugin-unsubscribe', requestId: duplicateRequestId },
    ]);
    expect(agent.sent).toContainEqual({
      type: 'plugin-topic-ack',
      subscriptionId: 'duplicate',
      through: 1,
    });
  });

  it('主动关闭桥时不依赖 socket 回调结算订阅，之后的新订阅立即失败', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), SilentCloseSocket);
    const agent = TopicSocket.instances[1]!;
    const activeOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'active.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'active'));
    const active = await activeOpening;
    const pending = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'pending.changed',
      listener: () => undefined,
    });

    bridge.close();

    await expect(pending).rejects.toThrow('连接已断开');
    expect((await active.closed).code).toBe('CONNECTION_CLOSED');
    await expect(
      bridge.openPluginTopic!({
        pluginId: 'publisher',
        topic: 'late.changed',
        listener: () => undefined,
      }),
    ).rejects.toThrow('连接已断开');
  });

  it('socket 同步发送失败会终止全部订阅，不留下 pending 或未处理 rejection', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const activeOpening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'active.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'active'));
    const active = await activeOpening;
    agent.failSends = true;

    agent.emit(deliveryFrame('active', 'active.changed', 1));
    await flushMicrotasks();

    expect((await active.closed).code).toBe('CONNECTION_CLOSED');
    await expect(
      bridge.openPluginTopic!({
        pluginId: 'publisher',
        topic: 'late.changed',
        listener: () => undefined,
      }),
    ).rejects.toThrow('send failed');
  });

  it('已知订阅收到 owner、topic 或 generation 漂移的投递时按协议错误关闭', async () => {
    TopicSocket.instances = [];
    const bridge = await openHostBridge(endpoint(), TopicSocket);
    const agent = TopicSocket.instances[1]!;
    const opening = bridge.openPluginTopic!({
      pluginId: 'publisher',
      topic: 'tasks.changed',
      listener: () => undefined,
    });
    agent.emit(openFrame(topicRequestOf(agent.sent[0]).requestId, 'active'));
    const active = await opening;

    agent.emit({
      ...deliveryFrame('active', 'tasks.changed', 1),
      generation: 5,
    });
    await flushMicrotasks();

    expect(agent.sent.at(-1)).toEqual({
      type: 'plugin-unsubscribe',
      subscriptionId: 'active',
    });
    expect(await active.closed).toEqual({
      code: 'PROTOCOL_ERROR',
      message: '后台服务返回了与订阅不一致的插件更新。',
    });
  });
});
