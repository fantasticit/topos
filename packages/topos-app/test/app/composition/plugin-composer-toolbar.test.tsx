/**
 * 输入框工具条浮层扩展（design §23.11，S-APP-09）：平台只认目录里 `popover` 布局的
 * `composer-addon` 界面与它经 `surface.report` 上报的 `progress` / `label`，不认识插件是谁。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginComposerAddons } from '@/app/composition/PluginComposerAddons.js';
import { PluginComposerToolbar } from '@/app/composition/PluginComposerToolbar.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import { ComposerAddressContext } from '@/features/conversation/ui/composer/composer-address.js';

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
});

const OWNER = '@fixture/meter-owner';

function catalogOf(state: PluginCatalogRow['state']): readonly PluginCatalogRow[] {
  return [
    {
      id: OWNER,
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state,
      capability: { title: '夹具计量', description: '测试夹具', icon: null },
      surfaces: [
        {
          pluginId: OWNER,
          pluginState: state,
          id: 'fixture-meter',
          title: '夹具计量',
          icon: 'database',
          slot: 'composer-addon',
          layout: 'popover',
          lifecycle: 'runtime',
        },
      ],
    },
  ];
}

function bridgeOf() {
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call: vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/meter.html',
            nonce: 'meter-nonce',
            sessionToken: 'meter-session',
            generation: 1,
          }
        : {},
    ),
  };
}

const CONVERSATION = { sessionId: 's1', title: '第一问', pulse: 1, phase: 'idle' };

async function connectedPort(): Promise<TestPort> {
  const frame = (await waitFor(() => {
    const found = document.querySelector('iframe[data-plugin-surface="fixture-meter"]');
    if (found === null) {
      throw new Error('iframe 尚未挂载');
    }
    return found;
  })) as HTMLIFrameElement;
  const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: {
        kind: 'topos.surface.connect',
        nonce: 'meter-nonce',
        protocol: { major: 1, minor: 0 },
        surfaceId: 'fixture-meter',
        generation: 1,
      },
    }),
  );
  const calls = post.mock.calls as unknown as readonly [unknown, unknown, TestPort[]][];
  const port = calls[0]?.[2]?.[0];
  if (port === undefined) {
    throw new Error('握手没有转交 MessagePort。');
  }
  return port;
}

async function report(port: TestPort, requestId: string, input: unknown): Promise<void> {
  await act(async () => {
    port.postMessage({
      kind: 'topos.surface.request',
      requestId,
      capability: 'surface.report',
      input,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function trigger(): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    '[data-composer-addon-trigger="fixture-meter"]',
  );
  if (found === null) {
    throw new Error('触发钮不存在');
  }
  return found;
}

describe('工具条触发钮的出现条件', () => {
  it('插件 active、有后台、有会话时出钮，且浮层关着时 iframe 已常驻', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = bridgeOf();
    render(
      <PluginComposerToolbar
        bridge={bridge}
        catalog={catalogOf('active')}
        conversation={CONVERSATION}
      />,
    );

    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    await waitFor(() =>
      expect(bridge.call).toHaveBeenCalledWith('plugin.surface.open', {
        pluginId: OWNER,
        surfaceId: 'fixture-meter',
      }),
    );
    await connectedPort();
  });

  it.each([
    ['插件停用', { catalog: catalogOf('disabled'), conversation: CONVERSATION, bridge: true }],
    ['没有会话', { catalog: catalogOf('active'), conversation: undefined, bridge: true }],
    ['后台未连上', { catalog: catalogOf('active'), conversation: CONVERSATION, bridge: false }],
  ])('%s：不出钮、不发起任何调用', (_name, input) => {
    const bridge = bridgeOf();
    render(
      <PluginComposerToolbar
        bridge={input.bridge ? bridge : undefined}
        catalog={input.catalog}
        conversation={input.conversation}
      />,
    );

    expect(document.querySelector('[data-composer-addon-trigger]')).toBeNull();
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it('输入框上方那一行的界面不上工具条', () => {
    const bridge = bridgeOf();
    const inline = catalogOf('active').map((row) => ({
      ...row,
      surfaces: row.surfaces.map((surface) => ({ ...surface, layout: 'inline' as const })),
    }));
    render(<PluginComposerToolbar bridge={bridge} catalog={inline} conversation={CONVERSATION} />);

    expect(document.querySelector('[data-composer-addon-trigger]')).toBeNull();
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it('浮层布局不进输入框上方那一行', () => {
    const bridge = bridgeOf();
    render(
      <PluginComposerAddons
        bridge={bridge}
        catalog={catalogOf('active')}
        conversation={CONVERSATION}
      />,
    );

    expect(document.querySelector('[data-plugin-composer-addons]')).toBeNull();
    expect(bridge.call).not.toHaveBeenCalled();
  });
});

describe('上报驱动触发钮', () => {
  it('进度画成圆环、读屏名取上报；越界的上报整条拒收', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    render(
      <PluginComposerToolbar
        bridge={bridgeOf()}
        catalog={catalogOf('active')}
        conversation={CONVERSATION}
      />,
    );
    const port = await connectedPort();

    expect(trigger().querySelector('[data-agent-icon]')).not.toBeNull();
    await report(port, 'r1', { progress: 0.625, label: '读屏名一' });
    expect(trigger().getAttribute('aria-label')).toBe('读屏名一');
    expect(
      trigger().querySelector('[data-addon-progress]')?.getAttribute('data-addon-progress'),
    ).toBe('62.5');

    await report(port, 'r2', { progress: 2, label: '读屏名二' });
    expect(trigger().getAttribute('aria-label')).toBe('读屏名一');
  });

  it('换会话时清掉上一条会话的上报', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = bridgeOf();
    const { rerender } = render(
      <PluginComposerToolbar
        bridge={bridge}
        catalog={catalogOf('active')}
        conversation={CONVERSATION}
      />,
    );
    const port = await connectedPort();
    await report(port, 'r1', { progress: 0.5, label: '读屏名一' });

    rerender(
      <PluginComposerToolbar
        bridge={bridge}
        catalog={catalogOf('active')}
        conversation={{ ...CONVERSATION, sessionId: 's2' }}
      />,
    );

    expect(trigger().getAttribute('aria-label')).toBe('夹具计量');
    expect(trigger().querySelector('[data-addon-progress]')).toBeNull();
  });
});

describe('平台浮层', () => {
  it('点开出标题行，关闭钮关上后焦点回到触发钮', async () => {
    render(
      <PluginComposerToolbar
        bridge={bridgeOf()}
        catalog={catalogOf('active')}
        conversation={CONVERSATION}
      />,
    );
    fireEvent.click(trigger());
    await waitFor(() => expect(trigger().getAttribute('aria-expanded')).toBe('true'));

    const close = screen.getByRole('button', { name: /关闭/u });
    fireEvent.click(close);

    await waitFor(() => expect(trigger().getAttribute('aria-expanded')).toBe('false'));
    expect(document.activeElement).toBe(trigger());
    expect(document.querySelector('[data-composer-popover="fixture-meter"]')).not.toBeNull();
  });

  it('界面经端口请求收起：开着时收起并把焦点还给触发钮；关着时拒收、不动焦点', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    render(
      <>
        <textarea aria-label="输入框" />
        <PluginComposerToolbar
          bridge={bridgeOf()}
          catalog={catalogOf('active')}
          conversation={CONVERSATION}
        />
      </>,
    );
    const port = await connectedPort();
    const outcomes: boolean[] = [];
    port.onmessage = (event) =>
      outcomes.push((event.data as { outcome: { ok: boolean } }).outcome.ok);
    const dismiss = async (requestId: string) => {
      await act(async () => {
        port.postMessage({
          kind: 'topos.surface.request',
          requestId,
          capability: 'surface.dismiss',
          input: {},
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    const input = screen.getByRole('textbox', { name: '输入框' });
    input.focus();
    await dismiss('r1');
    await waitFor(() => expect(outcomes).toHaveLength(1));
    expect(document.activeElement).toBe(input);

    fireEvent.click(trigger());
    await waitFor(() => expect(trigger().getAttribute('aria-expanded')).toBe('true'));
    await dismiss('r2');
    await waitFor(() => expect(trigger().getAttribute('aria-expanded')).toBe('false'));
    expect(document.activeElement).toBe(trigger());
    expect(outcomes).toEqual([false, true]);
  });
});

describe('工具条浮层扩展：B 类常驻', () => {
  it('会话不归它时触发钮隐藏、界面不卸载；切回不再打开会话', async () => {
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/meter.html',
            nonce: 'meter-nonce',
            sessionToken: 'meter-session',
            generation: 1,
          }
        : {},
    );
    const [plugin] = catalogOf('active');
    const catalog: readonly PluginCatalogRow[] = [
      {
        ...plugin!,
        surfaces: plugin!.surfaces.map((surface) => ({
          ...surface,
          composerVisibility: 'held' as const,
        })),
      },
    ];
    const view = (holder: string) => (
      <ComposerAddressContext.Provider value={{ holder, annotate: () => undefined }}>
        <PluginComposerToolbar
          bridge={{ previewOrigin: 'http://127.0.0.1:43110', call }}
          catalog={catalog}
          conversation={{ sessionId: 's1', title: '会话', pulse: 1, phase: 'idle' }}
        />
      </ComposerAddressContext.Provider>
    );
    const { rerender } = render(view(OWNER));
    const frame = await waitFor(() => {
      const found = document.querySelector('iframe[data-plugin-surface="fixture-meter"]');
      expect(found).not.toBeNull();
      return found;
    });
    rerender(view('@fixture/other'));
    expect(
      document
        .querySelector('[data-composer-addon-trigger="fixture-meter"]')
        ?.hasAttribute('hidden'),
    ).toBe(true);
    rerender(view(OWNER));
    expect(document.querySelector('iframe[data-plugin-surface="fixture-meter"]')).toBe(frame);
    expect(call.mock.calls.filter(([method]) => method === 'plugin.surface.open')).toHaveLength(1);
  });
});

describe('断连冻结（UX S3b：浮层是非页面型布局）', () => {
  it('浮层开着时断连：保持打开，界面冻结不可交互，不插说明条', async () => {
    const bridge = bridgeOf();
    const view = (connected: boolean) => (
      <PluginComposerToolbar
        {...(connected ? { bridge } : {})}
        catalog={catalogOf('active')}
        conversation={CONVERSATION}
      />
    );
    const { rerender } = render(view(true));
    fireEvent.click(trigger());
    await waitFor(() => expect(trigger().getAttribute('aria-expanded')).toBe('true'));
    const frame = await waitFor(() => {
      const found = document.querySelector('iframe[data-plugin-surface="fixture-meter"]');
      expect(found).not.toBeNull();
      return found;
    });

    rerender(view(false));

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('iframe[data-plugin-surface="fixture-meter"]')).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(true);
    expect(document.querySelector('[data-surface-state="disconnected"]')).toBeNull();
  });
});
