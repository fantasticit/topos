import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { EmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client.js';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import { SURFACE_RENEW_LEAD_MS } from '@/app/routing/plugin-surface-token.js';
import { SurfaceRetentionProvider } from '@/app/routing/surface-retention.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ORIGIN = 'http://127.0.0.1:43110';
const TTL = 300_000;
const rejection = () =>
  Object.assign(new Error('rejected'), {
    data: { code: 'PLUGIN_SURFACE_RENEWAL_REJECTED', reason: 'unknown' },
  });

const embedded: PluginCatalogSurface = {
  pluginId: '@fixture/owner',
  pluginState: 'active',
  id: 'fixture-panel',
  title: '示例界面',
  icon: 'puzzle',
  slot: 'app-feedback',
  layout: 'inline',
  lifecycle: 'runtime',
  execution: 'embedded',
};
const isolated: PluginCatalogSurface = {
  ...embedded,
  id: 'fixture-page',
  slot: 'route',
  layout: 'page',
  execution: 'isolated',
};

/** 假宿主：每次 open 签一枚新凭证；renew 按 `renewal` 决定延长、拒绝或没送达（普通错误）。 */
function fakeHost(origin = ORIGIN) {
  let opened = 0;
  const host = {
    renewal: 'renew' as 'renew' | 'reject' | 'unreachable',
    calls: [] as { method: string; params: Record<string, unknown> | undefined }[],
    opens: () => host.calls.filter(({ method }) => method === 'plugin.surface.open').length,
    of: (method: string) => host.calls.filter((call) => call.method === method),
    bridge(previewOrigin = origin): PluginSurfaceBridge {
      return {
        previewOrigin,
        call: async (method, params) => {
          host.calls.push({ method, params });
          if (method === 'plugin.surface.open') {
            opened += 1;
            const isEmbedded = params?.surfaceId === embedded.id;
            return {
              path: `/plugin-surface/token-${String(opened)}/dist/${isEmbedded ? 'surface.js' : 'index.html'}`,
              nonce: `nonce-${String(opened)}`,
              sessionToken: `token-${String(opened)}`,
              generation: 1,
              expiresAt: Date.now() + TTL,
              execution: isEmbedded ? 'embedded' : 'isolated',
              ...(isEmbedded ? { exportName: 'mountPluginSurface' } : {}),
            };
          }
          if (method === 'plugin.surface.renew') {
            if (host.renewal === 'reject') {
              throw rejection();
            }
            if (host.renewal === 'unreachable') {
              throw new Error('调用超时');
            }
            return { expiresAt: Date.now() + TTL };
          }
          return method === 'plugin.surface.close' ? { closed: true } : { ok: true };
        },
      };
    },
  };
  return host;
}

const frameOf = () => document.querySelector<HTMLIFrameElement>('iframe[data-plugin-surface]');
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
/** 假时钟下不能用 waitFor（它自己靠 setTimeout 计时）：推进几轮微任务与零时长定时器让提交落定。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

describe('同一凭证续期', () => {
  it('常驻嵌入界面临近到期时，control 调用续期同一凭证，不重新签发也不重挂载', async () => {
    let client: EmbeddedSurfaceClient | undefined;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const host = fakeHost();
    const mount = vi.fn((_element: HTMLElement, provided: EmbeddedSurfaceClient) => {
      client = provided;
      return () => undefined;
    });
    render(
      <PluginSurfaceHost
        active
        bridge={host.bridge()}
        loadModule={async () => ({ mountPluginSurface: mount })}
        surface={embedded}
      />,
    );
    await waitFor(() => expect(client).toBeDefined());
    clock.mockReturnValue(1000 + TTL - 1000);
    await client!.callControl('fixture.confirm', { id: 'item-1' });
    expect(host.of('plugin.surface.renew')).toEqual([
      { method: 'plugin.surface.renew', params: { sessionToken: 'token-1' } },
    ]);
    expect(host.of('plugin.call').at(-1)?.params?.surfaceSession).toBe('token-1');
    expect(host.opens()).toBe(1);
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it('隐藏的界面同样在到期前续期，iframe 不换地址', async () => {
    fakeClock();
    const host = fakeHost();
    render(<PluginSurfaceHost active visible={false} bridge={host.bridge()} surface={isolated} />);
    await settle();
    expect(frameOf()).not.toBeNull();
    const frame = frameOf();
    const src = frame?.src;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * TTL);
    });
    expect(host.of('plugin.surface.renew').length).toBeGreaterThanOrEqual(3);
    expect(host.opens()).toBe(1);
    expect(frameOf()).toBe(frame);
    expect(frameOf()?.src).toBe(src);
  });

  it('续期被拒时可见的界面立即重新打开，拿到新凭证', async () => {
    fakeClock();
    const host = fakeHost();
    host.renewal = 'reject';
    render(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await settle();
    expect(frameOf()).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TTL - SURFACE_RENEW_LEAD_MS);
    });
    await settle();
    expect(host.opens()).toBe(2);
    await settle();
    expect(frameOf()?.src).toContain('/plugin-surface/token-2/');
  });

  it('隐藏期间续期被拒：先卸下，再次显示时才重新打开', async () => {
    fakeClock();
    const host = fakeHost();
    host.renewal = 'reject';
    const bridge = host.bridge();
    const view = render(
      <PluginSurfaceHost active visible={false} bridge={bridge} surface={isolated} />,
    );
    await settle();
    expect(frameOf()).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TTL - SURFACE_RENEW_LEAD_MS);
    });
    await settle();
    expect(frameOf()).toBeNull();
    expect(host.opens()).toBe(1);
    view.rerender(<PluginSurfaceHost active visible bridge={bridge} surface={isolated} />);
    await settle();
    expect(host.opens()).toBe(2);
  });

  it('卸载时吊销会话', async () => {
    const host = fakeHost();
    const view = render(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() => expect(frameOf()).not.toBeNull());
    view.unmount();
    expect(host.of('plugin.surface.close')).toEqual([
      { method: 'plugin.surface.close', params: { sessionToken: 'token-1' } },
    ]);
  });
});

describe('隔离界面凭证', () => {
  it('窗口关闭时经会话登记吊销所有已签发的凭证', async () => {
    const host = fakeHost();
    const bridge = host.bridge();
    render(
      <SurfaceRetentionProvider>
        <PluginSurfaceHost active bridge={bridge} surface={isolated} />
        <PluginSurfaceHost
          active
          visible={false}
          bridge={bridge}
          surface={{ ...isolated, id: 'retained-page' }}
        />
      </SurfaceRetentionProvider>,
    );
    await waitFor(() =>
      expect(document.querySelectorAll('iframe[data-plugin-surface]')).toHaveLength(2),
    );
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(host.of('plugin.surface.close')).toHaveLength(2);
    expect(
      host
        .of('plugin.surface.close')
        .map(({ params }) => params?.sessionToken)
        .sort(),
    ).toEqual(['token-1', 'token-2']);
  });

  it('握手同时验证来源窗口与 nonce，独占端口使用宿主签发的凭证', async () => {
    const host = fakeHost();
    render(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() => expect(frameOf()?.contentWindow).toBeTruthy());
    const source = frameOf()!.contentWindow!;
    const post = vi.spyOn(source, 'postMessage').mockImplementation(() => undefined);
    const handshake = {
      kind: 'topos.surface.connect',
      nonce: 'nonce-1',
      protocol: { major: 1, minor: 0 },
      surfaceId: isolated.id,
      generation: 1,
    };
    window.dispatchEvent(new MessageEvent('message', { source: window, data: handshake }));
    window.dispatchEvent(
      new MessageEvent('message', {
        source,
        data: { ...handshake, nonce: 'wrong-nonce' },
      }),
    );
    expect(post).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent('message', { source, data: handshake }));
    expect(post).toHaveBeenCalledTimes(1);
    const calls = post.mock.calls as unknown as [unknown, string, MessagePort[]][];
    const client = calls[0]?.[2]?.[0];
    expect(client).toBeDefined();
    try {
      client!.postMessage({
        kind: 'topos.surface.request',
        requestId: 'fixture-request',
        capability: 'control.call',
        input: { method: 'fixture.read', params: { value: 9 } },
      });
      await waitFor(() =>
        expect(host.of('plugin.call')).toEqual([
          {
            method: 'plugin.call',
            params: {
              pluginId: isolated.pluginId,
              method: 'fixture.read',
              params: { value: 9 },
              surfaceSession: 'token-1',
            },
          },
        ]),
      );
    } finally {
      client?.close();
    }
  });
});

describe('断连冻结与重连换绑', () => {
  it('断连时界面留在原位且不可交互；重连后经新桥续期成功即恢复，不重新打开', async () => {
    const host = fakeHost();
    const view = render(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() => expect(frameOf()).not.toBeNull());
    const frame = frameOf();
    view.rerender(<PluginSurfaceHost active bridge={undefined} surface={isolated} />);
    expect(frameOf()).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(true);
    expect(document.querySelector('[data-surface-state="disconnected"]')).not.toBeNull();
    view.rerender(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() =>
      expect(document.querySelector('[data-surface-state="disconnected"]')).toBeNull(),
    );
    expect(host.of('plugin.surface.renew')).toHaveLength(1);
    expect(host.opens()).toBe(1);
    expect(frameOf()).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(false);
  });

  it('重连后续期被拒（宿主已不认这枚凭证）即重新打开', async () => {
    const host = fakeHost();
    const view = render(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() => expect(frameOf()).not.toBeNull());
    view.rerender(<PluginSurfaceHost active bridge={undefined} surface={isolated} />);
    host.renewal = 'reject';
    view.rerender(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() => expect(host.opens()).toBe(2));
    await waitFor(() => expect(frameOf()?.src).toContain('/plugin-surface/token-2/'));
  });

  // 用隐藏的界面：这里只看续期与冻结，不让沙箱页面没握手触发的加载时限混进来。
  it('重连后那次续期没送达：按重试间隔经新桥继续续期，成功即解冻，不重新打开', async () => {
    fakeClock();
    const host = fakeHost();
    const hidden = (bridge: PluginSurfaceBridge | undefined) => (
      <PluginSurfaceHost active visible={false} bridge={bridge} surface={isolated} />
    );
    const view = render(hidden(host.bridge()));
    await settle();
    const frame = frameOf();
    view.rerender(hidden(undefined));
    host.renewal = 'unreachable';
    view.rerender(hidden(host.bridge()));
    await settle();
    expect(document.querySelector('[data-surface-state="disconnected"]')).not.toBeNull();
    host.renewal = 'renew';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await settle();
    expect(document.querySelector('[data-surface-state="disconnected"]')).toBeNull();
    expect(host.of('plugin.surface.renew').length).toBeGreaterThanOrEqual(2);
    expect(host.opens()).toBe(1);
    expect(frameOf()).toBe(frame);
  });

  it('重连后续期一直没送达：越过有效期即作废，再次显示时重新打开', async () => {
    fakeClock();
    const host = fakeHost();
    const bridge = host.bridge();
    const view = render(
      <PluginSurfaceHost active visible={false} bridge={bridge} surface={isolated} />,
    );
    await settle();
    view.rerender(
      <PluginSurfaceHost active visible={false} bridge={undefined} surface={isolated} />,
    );
    host.renewal = 'unreachable';
    const next = host.bridge();
    view.rerender(<PluginSurfaceHost active visible={false} bridge={next} surface={isolated} />);
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TTL + 20_000);
    });
    await settle();
    expect(frameOf()).toBeNull();
    expect(host.opens()).toBe(1);
    host.renewal = 'renew';
    view.rerender(<PluginSurfaceHost active visible bridge={next} surface={isolated} />);
    await settle();
    expect(host.opens()).toBe(2);
  });

  it('端点变了（宿主换了进程）不必等续期，直接重新打开', async () => {
    const host = fakeHost();
    const view = render(<PluginSurfaceHost active bridge={host.bridge()} surface={isolated} />);
    await waitFor(() => expect(frameOf()).not.toBeNull());
    view.rerender(<PluginSurfaceHost active bridge={undefined} surface={isolated} />);
    view.rerender(
      <PluginSurfaceHost
        active
        bridge={host.bridge('http://127.0.0.1:43999')}
        surface={isolated}
      />,
    );
    await waitFor(() => expect(frameOf()?.src.startsWith('http://127.0.0.1:43999/')).toBe(true));
    expect(host.of('plugin.surface.renew')).toHaveLength(0);
    expect(host.opens()).toBe(2);
  });
});

it.each(['hide', 'unmount'] as const)('续期期间 %s 后不会继续提交写操作', async (action) => {
  let client: EmbeddedSurfaceClient | undefined;
  let release!: (value: unknown) => void;
  const renewed = new Promise((resolve) => {
    release = resolve;
  });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
  const call = vi.fn(async (method: string) => {
    if (method === 'plugin.surface.open') {
      return {
        path: '/plugin-surface/session/dist/surface.js',
        nonce: 'nonce',
        sessionToken: 'old',
        generation: 1,
        expiresAt: TTL,
        execution: 'embedded',
        exportName: 'mountPluginSurface',
      };
    }
    return method === 'plugin.surface.renew' ? renewed : {};
  });
  const props = {
    active: true,
    bridge: { call, previewOrigin: ORIGIN },
    loadModule: async () => ({
      mountPluginSurface: (_element: HTMLElement, provided: EmbeddedSurfaceClient) => {
        client = provided;
        return () => undefined;
      },
    }),
    surface: embedded,
  };
  const view = render(<PluginSurfaceHost {...props} />);
  await waitFor(() => expect(client).toBeDefined());
  clock.mockReturnValue(TTL - 1000);
  const rejected = expect(client!.callControl('fixture.confirm')).rejects.toThrow();
  await waitFor(() =>
    expect(call.mock.calls.some(([method]) => method === 'plugin.surface.renew')).toBe(true),
  );
  if (action === 'hide') {
    view.rerender(<PluginSurfaceHost {...props} visible={false} />);
  } else {
    view.unmount();
  }
  await rejected;
  await act(async () => {
    release({ expiresAt: 2 * TTL });
    await renewed;
  });
  expect(call.mock.calls.every(([method]) => method !== 'plugin.call')).toBe(true);
});

it('设置界面未握手时进入失败态，重试签发新会话', async () => {
  fakeClock();
  const host = fakeHost();
  const view = render(
    <PluginSurfaceHost active surface={{ ...isolated, slot: 'settings' }} bridge={host.bridge()} />,
  );
  await settle();
  expect(host.opens()).toBe(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(view.container.querySelector('[data-surface-state="failed"]')).not.toBeNull();
  const retry = view.container.querySelector<HTMLButtonElement>('button');
  expect(retry).not.toBeNull();
  await act(async () => {
    retry!.click();
  });
  await settle();
  expect(host.opens()).toBe(2);
  expect(view.container.querySelector('[data-surface-state="failed"]')).toBeNull();
});
