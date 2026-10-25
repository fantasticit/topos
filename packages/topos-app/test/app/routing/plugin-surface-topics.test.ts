import { describe, expect, it } from 'vitest';
import type { SurfaceTopicPush } from '@topos/plugin-contract';

import { createSurfaceTopicBridge } from '@/app/routing/plugin-surface-topics.js';
import type {
  OpenPluginTopicRequest,
  PluginTopicClosure,
  PluginTopicSubscription,
} from '@/platform/host/plugin-topic-client.js';

interface OpenedTopic {
  readonly request: OpenPluginTopicRequest;
  readonly closedByClient: () => boolean;
  end(closure: PluginTopicClosure): void;
}

/** 宿主主题订阅的替身：记下每次打开，按需推事件或从宿主一侧结束订阅。 */
function topicSource() {
  const opened: OpenedTopic[] = [];
  let failNext = false;
  return {
    opened,
    failNextOpen() {
      failNext = true;
    },
    source: {
      openPluginTopic(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription> {
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error('topic-unavailable'));
        }
        let settle: (closure: PluginTopicClosure) => void = () => undefined;
        let clientClosed = false;
        const closed = new Promise<PluginTopicClosure>((resolve) => {
          settle = resolve;
        });
        opened.push({
          request,
          closedByClient: () => clientClosed,
          end: (closure) => settle(closure),
        });
        return Promise.resolve({
          subscriptionId: `host-${String(opened.length)}`,
          plugin: { id: request.pluginId, version: '1.0.0', generation: 1, topic: request.topic },
          close() {
            clientClosed = true;
            settle({ code: 'CLIENT_CLOSED', message: '订阅已由客户端关闭。' });
          },
          closed,
        });
      },
    },
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function bridgeFor(
  topics: readonly string[] | undefined,
  source: ReturnType<typeof topicSource>['source'] | undefined,
) {
  const pushes: SurfaceTopicPush[] = [];
  const bridge = createSurfaceTopicBridge({
    pluginId: '@fixture/section-owner',
    topics,
    source: () => source,
    post: (push) => pushes.push(push),
  });
  return { bridge, pushes };
}

describe('分区桥：主题订阅授权', () => {
  it('只按界面所属插件的身份打开它自己声明的主题，并逐条带序号转发', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);

    await expect(bridge.subscribe('sub-a', 'fixture.updates')).resolves.toEqual({
      accepted: true,
    });
    expect(host.opened.map((entry) => [entry.request.pluginId, entry.request.topic])).toEqual([
      ['@fixture/section-owner', 'fixture.updates'],
    ]);
    await host.opened[0]?.request.listener({ cursor: 'c1', payload: { n: 1 } });
    await host.opened[0]?.request.listener({ cursor: 'c2', payload: { n: 2 } });

    expect(pushes).toEqual([
      {
        kind: 'topos.surface.topic',
        subscriptionId: 'sub-a',
        event: { type: 'message', seq: 1, payload: { n: 1 } },
      },
      {
        kind: 'topos.surface.topic',
        subscriptionId: 'sub-a',
        event: { type: 'message', seq: 2, payload: { n: 2 } },
      },
    ]);
  });

  it('未声明的主题一律拒绝，不向宿主发起订阅', async () => {
    const host = topicSource();
    const { bridge } = bridgeFor(['fixture.updates'], host.source);

    await expect(bridge.subscribe('sub-a', 'fixture.other')).rejects.toThrow();
    expect(host.opened).toEqual([]);
  });

  it('目录主题变更后使用新清单授权，并阻断已撤销主题的投递', async () => {
    const host = topicSource();
    const pushes: SurfaceTopicPush[] = [];
    let declared: readonly string[] = ['fixture.old'];
    const bridge = createSurfaceTopicBridge({
      pluginId: '@fixture/section-owner',
      topics: () => declared,
      source: () => host.source,
      post: (push) => pushes.push(push),
    });
    await bridge.subscribe('old', 'fixture.old');
    declared = ['fixture.new'];

    await bridge.subscribe('new', 'fixture.new');
    await host.opened[0]?.request.listener({ cursor: 'c1', payload: { n: 1 } });

    expect(host.opened.map((entry) => entry.request.topic)).toEqual(['fixture.old', 'fixture.new']);
    expect(host.opened[0]?.closedByClient()).toBe(true);
    expect(pushes).toEqual([]);
  });

  it('目录撤销八条静默订阅时释放额度，允许新主题订阅', async () => {
    const host = topicSource();
    let declared: readonly string[] = ['fixture.old'];
    const bridge = createSurfaceTopicBridge({
      pluginId: '@fixture/section-owner',
      topics: () => declared,
      source: () => host.source,
      post: () => undefined,
    });
    for (let index = 0; index < 8; index += 1) {
      await bridge.subscribe(`old-${String(index)}`, 'fixture.old');
    }
    declared = ['fixture.new'];

    await expect(bridge.subscribe('new', 'fixture.new')).resolves.toEqual({ accepted: true });
    expect(host.opened.slice(0, 8).every((entry) => entry.closedByClient())).toBe(true);
  });

  it('目录没给出主题清单时 fail-closed', async () => {
    const host = topicSource();
    const { bridge } = bridgeFor(undefined, host.source);

    await expect(bridge.subscribe('sub-a', 'fixture.updates')).rejects.toThrow();
    expect(host.opened).toEqual([]);
  });

  it('别的插件声明的主题不能借道订阅：身份永远取界面自己的插件', async () => {
    const host = topicSource();
    // 界面所属插件只声明了 fixture.updates；fixture.foreign 属于另一个插件。
    const { bridge } = bridgeFor(['fixture.updates'], host.source);

    await expect(bridge.subscribe('sub-a', 'fixture.foreign')).rejects.toThrow();
    await bridge.subscribe('sub-b', 'fixture.updates');
    expect(host.opened.every((entry) => entry.request.pluginId === '@fixture/section-owner')).toBe(
      true,
    );
  });

  it('重复的订阅标识与超过上限的订阅被拒绝', async () => {
    const host = topicSource();
    const { bridge } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    await expect(bridge.subscribe('sub-a', 'fixture.updates')).rejects.toThrow();
    for (let index = 1; index < 8; index += 1) {
      await bridge.subscribe(`more-${String(index)}`, 'fixture.updates');
    }
    await expect(bridge.subscribe('one-too-many', 'fixture.updates')).rejects.toThrow();
  });

  it('后台服务不支持插件订阅时拒绝，而不是悬着', async () => {
    const { bridge } = bridgeFor(['fixture.updates'], undefined);

    await expect(bridge.subscribe('sub-a', 'fixture.updates')).rejects.toThrow();
  });
});

describe('分区桥：撤销与重新同步', () => {
  it('反复隐藏与返回会取消旧打开请求，不耗尽宿主订阅额度', async () => {
    let outstanding = 0;
    const source = {
      openPluginTopic(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription> {
        if (outstanding >= 64) {
          return Promise.reject(new Error('subscription-limit'));
        }
        outstanding += 1;
        return new Promise((_, reject) => {
          request.signal?.addEventListener('abort', () => {
            outstanding -= 1;
            reject(new Error('cancelled'));
          });
        });
      },
    };
    const { bridge } = bridgeFor(['fixture.updates'], source);
    const first = bridge.subscribe('sub-a', 'fixture.updates');
    for (let index = 0; index < 65; index += 1) {
      bridge.suspend();
      if (index === 0) {
        await expect(first).resolves.toEqual({ accepted: true });
      }
      expect(outstanding).toBe(0);
      bridge.resume();
      await settle();
      expect(outstanding).toBe(1);
    }
    bridge.dispose();
    expect(outstanding).toBe(0);
  });

  it('同步切走再返回时旧请求应答不改变新连接的投递状态', async () => {
    const host = topicSource();
    let first = true;
    const source = {
      openPluginTopic(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription> {
        if (!first) {
          return host.source.openPluginTopic(request);
        }
        first = false;
        return new Promise(() => undefined);
      },
    };
    const { bridge } = bridgeFor(['fixture.updates'], source);
    const pending = bridge.subscribe('sub-a', 'fixture.updates');
    bridge.suspend();
    bridge.resume();
    await expect(pending).resolves.toEqual({ accepted: true });
    await settle();
    expect(host.opened).toHaveLength(1);

    host.opened[0]?.end({ code: 'CONNECTION_CLOSED', message: '连接已断开。' });
    await settle();
    expect(host.opened).toHaveLength(1);
  });

  it('旧订阅失败不能删除复用相同标识的新订阅', async () => {
    const host = topicSource();
    let failOld!: (error: Error) => void;
    let first = true;
    const source = {
      openPluginTopic(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription> {
        if (!first) {
          return host.source.openPluginTopic(request);
        }
        first = false;
        return new Promise((_, reject) => {
          failOld = reject;
        });
      },
    };
    const { bridge, pushes } = bridgeFor(['fixture.updates'], source);
    const old = bridge.subscribe('same-id', 'fixture.updates');
    bridge.unsubscribe('same-id');
    await bridge.subscribe('same-id', 'fixture.updates');

    failOld(new Error('old-subscription-failed'));
    await expect(old).resolves.toEqual({ accepted: true });
    await host.opened[0]?.request.listener({ cursor: 'new', payload: { n: 1 } });
    expect(pushes).toEqual([
      {
        kind: 'topos.surface.topic',
        subscriptionId: 'same-id',
        event: { type: 'message', seq: 1, payload: { n: 1 } },
      },
    ]);
  });

  it('旧连接的关闭回调晚于页面返回时不能重复开启宿主订阅', async () => {
    const host = topicSource();
    let closeOld!: (closure: PluginTopicClosure) => void;
    let openings = 0;
    const source = {
      async openPluginTopic(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription> {
        openings += 1;
        if (openings > 1) {
          return host.source.openPluginTopic(request);
        }
        const closed = new Promise<PluginTopicClosure>((resolve) => {
          closeOld = resolve;
        });
        return {
          subscriptionId: 'old-host',
          plugin: { id: request.pluginId, version: '1.0.0', generation: 1, topic: request.topic },
          close() {},
          closed,
        };
      },
    };
    const { bridge, pushes } = bridgeFor(['fixture.updates'], source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    bridge.suspend();
    bridge.resume();
    await settle();
    expect(openings).toBe(2);
    closeOld({ code: 'CONNECTION_CLOSED', message: '旧连接已关闭。' });
    await settle();

    expect(openings).toBe(2);
    expect(pushes).toEqual([
      { kind: 'topos.surface.topic', subscriptionId: 'sub-a', event: { type: 'resync' } },
    ]);
  });

  it('隐藏期间只记录订阅意图，返回后才连接宿主', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    bridge.suspend();

    await expect(bridge.subscribe('sub-hidden', 'fixture.updates')).resolves.toEqual({
      accepted: true,
    });
    expect(host.opened).toEqual([]);

    bridge.resume();
    await settle();
    expect(host.opened).toHaveLength(1);
    expect(pushes).toEqual([
      { kind: 'topos.surface.topic', subscriptionId: 'sub-hidden', event: { type: 'resync' } },
    ]);
  });

  it('隐藏时暂停宿主订阅并忽略迟到事件，返回时续订且通知界面重新同步', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    bridge.suspend();
    await host.opened[0]?.request.listener({ cursor: 'late', payload: { n: 1 } });
    expect(host.opened[0]?.closedByClient()).toBe(true);
    expect(pushes).toEqual([]);

    bridge.resume();
    await settle();
    expect(host.opened).toHaveLength(2);
    expect(pushes).toEqual([
      { kind: 'topos.surface.topic', subscriptionId: 'sub-a', event: { type: 'resync' } },
    ]);
    await host.opened[1]?.request.listener({ cursor: 'fresh', payload: { n: 2 } });
    expect(pushes[1]).toEqual({
      kind: 'topos.surface.topic',
      subscriptionId: 'sub-a',
      event: { type: 'message', seq: 1, payload: { n: 2 } },
    });
  });

  it('订阅尚未打开就切走并返回时关闭旧订阅，保留返回后的新订阅', async () => {
    const host = topicSource();
    let release!: () => void;
    let first = true;
    const source = {
      openPluginTopic: (request: OpenPluginTopicRequest) => {
        if (!first) {
          return host.source.openPluginTopic(request);
        }
        first = false;
        return new Promise<PluginTopicSubscription>((resolve) => {
          release = () => void host.source.openPluginTopic(request).then(resolve);
        });
      },
    };
    const { bridge, pushes } = bridgeFor(['fixture.updates'], source);
    const pending = bridge.subscribe('sub-a', 'fixture.updates');

    bridge.suspend();
    await expect(pending).resolves.toEqual({ accepted: true });
    bridge.resume();
    await settle();
    expect(pushes).toEqual([
      { kind: 'topos.surface.topic', subscriptionId: 'sub-a', event: { type: 'resync' } },
    ]);
    expect(host.opened).toHaveLength(1);
    expect(host.opened[0]?.closedByClient()).toBe(false);
    release();
    await settle();
    expect(host.opened).toHaveLength(2);
    expect(host.opened[0]?.closedByClient()).toBe(false);
    expect(host.opened[1]?.closedByClient()).toBe(true);
  });

  it('撤销（插件停用或界面卸载）后关掉宿主订阅，迟到的事件不再投递', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    bridge.dispose();
    await host.opened[0]?.request.listener({ cursor: 'late', payload: { n: 9 } });

    expect(host.opened[0]?.closedByClient()).toBe(true);
    expect(pushes).toEqual([]);
    await expect(bridge.subscribe('sub-b', 'fixture.updates')).rejects.toThrow();
  });

  it('撤销发生在宿主应答之前时，应答到达即关闭订阅', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    const pending = bridge.subscribe('sub-a', 'fixture.updates');
    bridge.dispose();
    await pending.catch(() => undefined);
    await settle();

    expect(host.opened[0]?.closedByClient()).toBe(true);
    await host.opened[0]?.request.listener({ cursor: 'late', payload: {} });
    expect(pushes).toEqual([]);
  });

  it('界面退订后关掉宿主订阅，之后的事件不再投递', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    expect(bridge.unsubscribe('sub-a')).toEqual({ accepted: true });
    await host.opened[0]?.request.listener({ cursor: 'late', payload: {} });

    expect(host.opened[0]?.closedByClient()).toBe(true);
    expect(pushes).toEqual([]);
  });

  it('宿主一侧结束订阅（如断线）时推一次 resync，并以新订阅续上', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    host.opened[0]?.end({ code: 'CONNECTION_CLOSED', message: '连接已断开。' });
    await settle();
    await host.opened[1]?.request.listener({ cursor: 'c1', payload: { n: 1 } });

    expect(pushes).toEqual([
      { kind: 'topos.surface.topic', subscriptionId: 'sub-a', event: { type: 'resync' } },
      {
        kind: 'topos.surface.topic',
        subscriptionId: 'sub-a',
        event: { type: 'message', seq: 1, payload: { n: 1 } },
      },
    ]);
    expect(host.opened[1]?.request.pluginId).toBe('@fixture/section-owner');
  });

  it('续订失败时只推那一次 resync，不再重试', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    host.failNextOpen();
    host.opened[0]?.end({ code: 'plugin-unavailable', message: '插件当前不可用。' });
    await settle();

    expect(pushes).toEqual([
      { kind: 'topos.surface.topic', subscriptionId: 'sub-a', event: { type: 'resync' } },
    ]);
    expect(host.opened).toHaveLength(1);
  });

  it('续上的订阅未投递任何事件又结束时不再循环续订', async () => {
    const host = topicSource();
    const { bridge, pushes } = bridgeFor(['fixture.updates'], host.source);
    await bridge.subscribe('sub-a', 'fixture.updates');

    host.opened[0]?.end({ code: 'completed', message: '插件主题订阅已结束。' });
    await settle();
    host.opened[1]?.end({ code: 'completed', message: '插件主题订阅已结束。' });
    await settle();

    expect(host.opened).toHaveLength(2);
    expect(pushes.filter((push) => push.event.type === 'resync')).toHaveLength(2);
  });
});
