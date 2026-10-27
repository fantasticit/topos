import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { SurfaceAppearanceIntentProvider } from '@/app/routing/surface-appearance-intent.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type {
  OpenPluginTopicRequest,
  PluginTopicSubscription,
} from '@/platform/host/plugin-topic-client.js';

const NativeMessageChannel = globalThis.MessageChannel;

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

class TestMessageChannel {
  readonly port1 = new TestPort();
  readonly port2 = new TestPort();

  constructor() {
    this.port1.peer = this.port2;
    this.port2.peer = this.port1;
  }
}

afterEach(() => {
  cleanup();
  globalThis.MessageChannel = NativeMessageChannel;
  delete document.documentElement.dataset['scheme'];
  delete document.documentElement.dataset['bgImage'];
});

const section: PluginCatalogSurface = {
  pluginId: '@fixture/section-owner',
  pluginState: 'active',
  id: 'fixture-section',
  title: '夹具分区',
  icon: 'list',
  slot: 'conversation-inspector',
  layout: 'inline',
  lifecycle: 'runtime',
  order: 150,
  visibleWhen: 'always',
  topics: ['fixture.updates'],
};

function hostWithTopics() {
  const opened: Array<{ request: OpenPluginTopicRequest; closed: () => boolean }> = [];
  const bridge = {
    previewOrigin: 'http://127.0.0.1:43110',
    call: vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/section.html',
            nonce: 'section-nonce',
            sessionToken: 'section-session',
            generation: 1,
          }
        : {},
    ),
    openPluginTopic: vi.fn(async (request: OpenPluginTopicRequest) => {
      let clientClosed = false;
      opened.push({ request, closed: () => clientClosed });
      const subscription: PluginTopicSubscription = {
        subscriptionId: 'host-1',
        plugin: { id: request.pluginId, version: '1.0.0', generation: 1, topic: request.topic },
        close: () => {
          clientClosed = true;
        },
        closed: new Promise(() => undefined),
      };
      return subscription;
    }),
  };
  return { bridge, opened };
}

async function connectedPort(
  onConnect?: (port: TestPort) => void,
  protocolMinor = 0,
): Promise<TestPort> {
  const frame = (await screen.findByTitle('夹具分区')) as HTMLIFrameElement;
  const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: {
        kind: 'topos.surface.connect',
        nonce: 'section-nonce',
        protocol: { major: 1, minor: protocolMinor },
        surfaceId: 'fixture-section',
        generation: 1,
      },
    }),
  );
  const calls = post.mock.calls as unknown as readonly [unknown, unknown, TestPort[]][];
  const port = calls[0]?.[2]?.[0];
  if (port === undefined) {
    throw new Error('握手没有转交 MessagePort。');
  }
  onConnect?.(port);
  return port;
}

function request(port: TestPort, requestId: string, capability: string, input: unknown): void {
  port.postMessage({ kind: 'topos.surface.request', requestId, capability, input });
}

describe('界面容器：主题订阅与摘要上报经独占端口', () => {
  it('旧协议的 iframe 若先完成加载，首次外观推送不会撤掉兼容就绪状态', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const frame = await screen.findByTitle('夹具分区');
    fireEvent.load(frame);
    await connectedPort(undefined, 2);
    await waitFor(() =>
      expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe(
        'true',
      ),
    );
  });

  it('新版隔离界面在确认首次外观前保持隐藏', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const port = await connectedPort(undefined, 3);
    const frame = screen.getByTitle('夹具分区');
    fireEvent.load(frame);
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    document.documentElement.dataset['scheme'] = 'dark';
    port.postMessage({
      kind: 'topos.surface.appearance-ready',
      scheme: 'light',
      backgroundImage: 'off',
    });
    await Promise.resolve();
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    port.postMessage({
      kind: 'topos.surface.appearance-ready',
      scheme: 'dark',
      backgroundImage: 'off',
    });
    await waitFor(() =>
      expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe(
        'true',
      ),
    );
  });

  it('首次外观确认后、iframe 加载前切换主题时等待新确认', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    const { bridge } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const port = await connectedPort(undefined, 3);
    const frame = screen.getByTitle('夹具分区');
    port.postMessage({
      kind: 'topos.surface.appearance-ready',
      scheme: 'dark',
      backgroundImage: 'off',
    });
    await Promise.resolve();
    document.documentElement.dataset['scheme'] = 'light';
    fireEvent.load(frame);
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    port.postMessage({
      kind: 'topos.surface.appearance-ready',
      scheme: 'light',
      backgroundImage: 'off',
    });
    await waitFor(() =>
      expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe(
        'true',
      ),
    );
  });

  it('暗亮暗快速切换时旧确认不能揭开尚未应用最新外观的 iframe', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    const { bridge } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const pushes: Array<Record<string, unknown>> = [];
    const port = await connectedPort((connected) => {
      connected.onmessage = (event) => pushes.push(event.data as Record<string, unknown>);
    }, 4);
    const frame = screen.getByTitle('夹具分区');
    fireEvent.load(frame);
    await waitFor(() => expect(pushes).toHaveLength(1));
    document.documentElement.dataset['scheme'] = 'light';
    await waitFor(() => expect(pushes).toHaveLength(2));
    document.documentElement.dataset['scheme'] = 'dark';
    await waitFor(() => expect(pushes).toHaveLength(3));

    const first = pushes[0];
    const latest = pushes[2];
    expect(pushes.map((push) => push['revision'])).toEqual([1, 2, 3]);
    await act(async () => {
      port.postMessage({ ...first, kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    port.postMessage({ ...latest, kind: 'topos.surface.appearance-ready' });
    await waitFor(() =>
      expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe(
        'true',
      ),
    );
  });

  it('确认被接收后到首次显示提交前换色仍保持 iframe 隐藏', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    const { bridge } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const pushes: Array<Record<string, unknown>> = [];
    const port = await connectedPort((connected) => {
      connected.onmessage = (event) => pushes.push(event.data as Record<string, unknown>);
    }, 4);
    const frame = screen.getByTitle('夹具分区');
    fireEvent.load(frame);
    await waitFor(() => expect(pushes).toHaveLength(1));
    await act(async () => {
      port.postMessage({ ...pushes[0], kind: 'topos.surface.appearance-ready' });
      await Promise.resolve();
      document.documentElement.dataset['scheme'] = 'light';
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    await waitFor(() => expect(pushes).toHaveLength(2));
    await act(async () => {
      port.postMessage({ ...pushes[1], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');
  });

  it('应用状态已切换但根节点的被动同步尚未执行时不显示旧外观', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    const { bridge } = hostWithTopics();
    const host = (scheme: 'dark' | 'light') => (
      <SurfaceAppearanceIntentProvider value={{ scheme, backgroundImage: 'off' }}>
        <PluginSurfaceHost active bridge={bridge} surface={section} />
      </SurfaceAppearanceIntentProvider>
    );
    const view = render(host('dark'));
    const pushes: Array<Record<string, unknown>> = [];
    const port = await connectedPort((connected) => {
      connected.onmessage = (event) => pushes.push(event.data as Record<string, unknown>);
    }, 4);
    const frame = screen.getByTitle('夹具分区');
    fireEvent.load(frame);
    await waitFor(() => expect(pushes).toHaveLength(1));

    view.rerender(host('light'));
    await act(async () => {
      port.postMessage({ ...pushes[0], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');

    document.documentElement.dataset['scheme'] = 'light';
    await waitFor(() => expect(pushes).toHaveLength(2));
    await act(async () => {
      port.postMessage({ ...pushes[1], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');
  });

  it('首次可见状态提交后、浏览器绘制前再次切色时仍不显示旧外观', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    const { bridge } = hostWithTopics();
    const host = (scheme: 'dark' | 'light') => (
      <SurfaceAppearanceIntentProvider value={{ scheme, backgroundImage: 'off' }}>
        <PluginSurfaceHost active bridge={bridge} surface={section} />
      </SurfaceAppearanceIntentProvider>
    );
    const view = render(host('dark'));
    const pushes: Array<Record<string, unknown>> = [];
    const port = await connectedPort((connected) => {
      connected.onmessage = (event) => pushes.push(event.data as Record<string, unknown>);
    }, 4);
    const frame = screen.getByTitle('夹具分区');
    fireEvent.load(frame);
    await waitFor(() => expect(pushes).toHaveLength(1));
    await act(async () => {
      port.postMessage({ ...pushes[0], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');

    view.rerender(host('light'));
    document.documentElement.dataset['scheme'] = 'light';
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    await waitFor(() => expect(pushes).toHaveLength(2));
    await act(async () => {
      port.postMessage({ ...pushes[1], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');
  });

  it('独立预览的根节点在首次绘制前变色时立即撤下旧确认', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    const { bridge } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const pushes: Array<Record<string, unknown>> = [];
    const port = await connectedPort((connected) => {
      connected.onmessage = (event) => pushes.push(event.data as Record<string, unknown>);
    }, 4);
    const frame = screen.getByTitle('夹具分区');
    fireEvent.load(frame);
    await waitFor(() => expect(pushes).toHaveLength(1));
    await act(async () => {
      port.postMessage({ ...pushes[0], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');

    document.documentElement.dataset['scheme'] = 'light';
    await waitFor(() => expect(pushes).toHaveLength(2));
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('false');
    await act(async () => {
      port.postMessage({ ...pushes[1], kind: 'topos.surface.appearance-ready' });
    });
    expect(frame.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');
  });

  it('初次连接与宿主实时切换都向隔离界面推送外观，卸载后停止', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    document.documentElement.dataset['scheme'] = 'dark';
    document.documentElement.dataset['bgImage'] = 'on';
    const { bridge } = hostWithTopics();
    const view = render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const received: unknown[] = [];
    const port = await connectedPort((port) => {
      port.onmessage = (event) => received.push(event.data);
    });
    await waitFor(() =>
      expect(received).toContainEqual({
        kind: 'topos.surface.appearance',
        scheme: 'dark',
        backgroundImage: 'on',
        revision: 1,
      }),
    );
    document.documentElement.dataset['scheme'] = 'light';
    document.documentElement.dataset['bgImage'] = 'off';
    await waitFor(() =>
      expect(received.at(-1)).toEqual({
        kind: 'topos.surface.appearance',
        scheme: 'light',
        backgroundImage: 'off',
        revision: 2,
      }),
    );
    view.unmount();
    const post = vi.spyOn(port.peer as TestPort, 'postMessage');
    document.documentElement.dataset['scheme'] = 'dark';
    await Promise.resolve();
    expect(post).not.toHaveBeenCalled();
  });

  it('声明过的主题按界面所属插件订阅并把事件推回端口；未声明的被拒', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge, opened } = hostWithTopics();
    render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const port = await connectedPort();
    const received: Array<Record<string, unknown>> = [];
    port.onmessage = (event) => received.push(event.data as Record<string, unknown>);

    request(port, 'r1', 'topic.subscribe', { subscriptionId: 'sub-a', topic: 'fixture.updates' });
    request(port, 'r2', 'topic.subscribe', { subscriptionId: 'sub-b', topic: 'fixture.other' });
    await waitFor(() => expect(received).toHaveLength(2));
    await opened[0]?.request.listener({ cursor: 'c1', payload: { n: 1 } });
    await waitFor(() => expect(received).toHaveLength(3));

    expect(opened.map((entry) => [entry.request.pluginId, entry.request.topic])).toEqual([
      ['@fixture/section-owner', 'fixture.updates'],
    ]);
    const outcomes = Object.fromEntries(
      received
        .filter((data) => data.kind === 'topos.surface.response')
        .map((data) => [data.requestId, (data.outcome as { ok: boolean }).ok]),
    );
    expect(outcomes).toEqual({ r1: true, r2: false });
    expect(received.find((data) => data.kind === 'topos.surface.topic')).toEqual({
      kind: 'topos.surface.topic',
      subscriptionId: 'sub-a',
      event: { type: 'message', seq: 1, payload: { n: 1 } },
    });
  });

  it('界面卸载（插件停用撤销界面）即关闭宿主订阅，迟到事件不再进端口', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge, opened } = hostWithTopics();
    const view = render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const port = await connectedPort();
    const received: unknown[] = [];
    port.onmessage = (event) => received.push(event.data);
    request(port, 'r1', 'topic.subscribe', { subscriptionId: 'sub-a', topic: 'fixture.updates' });
    await waitFor(() => expect(received).toHaveLength(1));

    view.rerender(<PluginSurfaceHost active={false} bridge={bridge} surface={section} />);
    const post = vi.spyOn(port.peer as TestPort, 'postMessage');
    await opened[0]?.request.listener({ cursor: 'late', payload: {} });

    expect(opened[0]?.closed()).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it('摘要只在外层接收时交付，否则拒收', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge } = hostWithTopics();
    const onReport = vi.fn();
    const view = render(
      <PluginSurfaceHost active bridge={bridge} onReport={onReport} surface={section} />,
    );
    const port = await connectedPort();
    const received: Array<Record<string, unknown>> = [];
    port.onmessage = (event) => received.push(event.data as Record<string, unknown>);

    request(port, 'r1', 'surface.report', { height: 140, count: 2, active: true });
    await waitFor(() => expect(received).toHaveLength(1));
    expect(onReport).toHaveBeenCalledWith({ height: 140, count: 2, active: true });

    view.rerender(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    request(port, 'r2', 'surface.report', { count: 3 });
    await waitFor(() => expect(received).toHaveLength(2));
    expect((received[1]?.outcome as { ok: boolean }).ok).toBe(false);
    expect(onReport).toHaveBeenCalledTimes(1);
  });

  it('会话打不开时通知外层', async () => {
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={{
          previewOrigin: 'http://127.0.0.1:43110',
          call: async () => Promise.reject(new Error('x')),
        }}
        onFailure={onFailure}
        surface={section}
      />,
    );
    await waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1));
  });

  it('收起请求只经这次会话的独占端口生效：会话一换，旧端口发来的 surface.dismiss 不再收起浮层', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge } = hostWithTopics();
    const onDismiss = vi.fn(() => true);
    const view = render(
      <PluginSurfaceHost active bridge={bridge} onDismiss={onDismiss} surface={section} />,
    );
    const stale = await connectedPort();
    const staleReceived: Array<Record<string, unknown>> = [];
    stale.onmessage = (event) => staleReceived.push(event.data as Record<string, unknown>);
    request(stale, 'r1', 'surface.dismiss', {});
    await waitFor(() => expect(staleReceived).toHaveLength(1));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // 浮层所在位置重新打开界面：新会话、新端口。
    view.rerender(
      <PluginSurfaceHost active={false} bridge={bridge} onDismiss={onDismiss} surface={section} />,
    );
    view.rerender(
      <PluginSurfaceHost active bridge={bridge} onDismiss={onDismiss} surface={section} />,
    );
    const fresh = await connectedPort();
    request(stale, 'r2', 'surface.dismiss', {});
    const freshReceived: Array<Record<string, unknown>> = [];
    fresh.onmessage = (event) => freshReceived.push(event.data as Record<string, unknown>);
    request(fresh, 'r3', 'surface.dismiss', {});
    await waitFor(() => expect(freshReceived).toHaveLength(1));
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(staleReceived).toHaveLength(1);
  });

  it('外层不收或此刻没有打开的浮层时，收起请求被拒', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge } = hostWithTopics();
    const view = render(<PluginSurfaceHost active bridge={bridge} surface={section} />);
    const port = await connectedPort();
    const received: Array<Record<string, unknown>> = [];
    port.onmessage = (event) => received.push(event.data as Record<string, unknown>);
    request(port, 'r1', 'surface.dismiss', {});
    view.rerender(
      <PluginSurfaceHost active bridge={bridge} onDismiss={() => false} surface={section} />,
    );
    request(port, 'r2', 'surface.dismiss', {});
    await waitFor(() => expect(received).toHaveLength(2));
    expect(received.map((data) => (data.outcome as { ok: boolean }).ok)).toEqual([false, false]);
  });
});

describe('界面容器：实时卡实例经独占端口推给界面（design §23.22）', () => {
  it('连上时推一次这一组，之后每次变化整组再推', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const { bridge } = hostWithTopics();
    const card = {
      ...section,
      slot: 'transcript-card' as const,
      visibleWhen: undefined,
      order: undefined,
    };
    const first = [{ key: 'm1', payload: { n: 1 } }];
    const view = render(
      <PluginSurfaceHost active bridge={bridge} surface={card} instances={first} />,
    );
    const frame = (await screen.findByTitle('夹具分区')) as HTMLIFrameElement;
    const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
    const received: unknown[] = [];
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          kind: 'topos.surface.connect',
          nonce: 'section-nonce',
          protocol: { major: 1, minor: 0 },
          surfaceId: 'fixture-section',
          generation: 1,
        },
      }),
    );
    // 首推在握手的同一拍排进端口；监听必须在那一拍之内挂上，才证明它不是后补的。
    const calls = post.mock.calls as unknown as readonly [unknown, unknown, TestPort[]][];
    const port = calls[0]?.[2]?.[0] as TestPort;
    port.onmessage = (event) => received.push(event.data);
    await waitFor(() => {
      expect(
        received.filter((value) => (value as { kind: string }).kind === 'topos.surface.instances'),
      ).toEqual([{ kind: 'topos.surface.instances', instances: first }]);
    });

    const next = [
      { key: 'm1', payload: { n: 2 } },
      { key: 'm2', payload: { n: 1 } },
    ];
    view.rerender(<PluginSurfaceHost active bridge={bridge} surface={card} instances={next} />);
    await waitFor(() => {
      expect(received.at(-1)).toEqual({ kind: 'topos.surface.instances', instances: next });
    });
  });
});
