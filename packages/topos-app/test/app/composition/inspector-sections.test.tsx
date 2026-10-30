import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConversationMonitor } from '@/app/composition/ConversationMonitor.js';
import { SURFACE_LOAD_TIMEOUT_MS } from '@/app/routing/plugin-surface-load.js';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { InspectorSectionsInput } from '@/app/composition/InspectorSections.js';
import type { PluginInspectorSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { FileEntry } from '@/features/file-sources/index.js';
import { asFileEntry } from '@/../test/fixtures/file-entries';
import type { GuiRow } from '@/features/conversation/model/index.js';

import { activityRows } from '../../fixtures/plugin-activity.js';

vi.mock('@/features/conversation/index.js', () => ({
  ActiveDock: () => <div data-active-dock-stub="true" />,
}));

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

function section(
  overrides: Partial<PluginInspectorSurface> & Pick<PluginInspectorSurface, 'id' | 'title'>,
): PluginInspectorSurface {
  return {
    pluginId: '@fixture/section-owner',
    pluginState: 'active',
    icon: 'list',
    slot: 'conversation-inspector',
    layout: 'inline',
    lifecycle: 'runtime',
    order: 150,
    visibleWhen: 'always',
    topics: [],
    ...overrides,
  };
}

function bridgeOf(open: (surfaceId: string) => Promise<unknown>) {
  let issued = 0;
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method !== 'plugin.surface.open') {
        return {};
      }
      await open(String(params?.surfaceId));
      issued += 1;
      return {
        path: `/plugin-surface/opaque-${String(issued)}/dist/section.html`,
        nonce: `nonce-${String(params?.surfaceId)}`,
        sessionToken: `session-${String(issued)}`,
        generation: 1,
      };
    }),
  };
}

const okBridge = () => bridgeOf(async () => undefined);

function fileOf(id: string) {
  return asFileEntry({
    id,
    sessionId: 's1',
    name: `${id}.md`,
    kind: 'document',
    status: 'available',
    bytes: 1_024,
    createdAt: 1,
    mediaType: 'text/markdown',
  });
}

function monitor(
  sections: InspectorSectionsInput,
  files: readonly FileEntry[] = [],
  rows: readonly GuiRow[] = [],
  sessionId = 's1',
  visible = true,
) {
  return (
    <ConversationMonitor
      rows={rows}
      files={files}
      sessionId={sessionId}
      sections={sections}
      visible={visible}
    />
  );
}

const ports = new Map<string, TestPort>();
let reports = 0;
afterEach(() => ports.clear());

/** 扮演分区 iframe：首次上报前完成握手，之后复用同一独占端口发 surface.report。 */
async function report(surfaceId: string, summary: Record<string, unknown>): Promise<void> {
  const port = ports.get(surfaceId) ?? handshake(surfaceId);
  ports.set(surfaceId, port);
  await act(async () => {
    port.postMessage({
      kind: 'topos.surface.request',
      requestId: `report-${String((reports += 1))}`,
      capability: 'surface.report',
      input: summary,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function handshake(surfaceId: string): TestPort {
  const frame = currentOrAny<HTMLIFrameElement>(`iframe[data-plugin-surface="${surfaceId}"]`);
  if (frame?.contentWindow === null || frame === null) {
    throw new Error(`分区 ${surfaceId} 没有 iframe。`);
  }
  frame.dispatchEvent(new Event('load'));
  const post = vi.spyOn(frame.contentWindow, 'postMessage');
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: {
        kind: 'topos.surface.connect',
        nonce: `nonce-${surfaceId}`,
        protocol: { major: 1, minor: 0 },
        surfaceId,
        generation: 1,
      },
    }),
  );
  const calls = post.mock.calls as unknown as readonly [unknown, unknown, TestPort[]][];
  const port = calls.at(-1)?.[2]?.[0];
  if (port === undefined) {
    throw new Error('握手没有转交 MessagePort。');
  }
  return port;
}

function sectionElement(id: string): HTMLElement | null {
  return currentOrAny<HTMLElement>(`[data-inspector-section="${id}"]`);
}

/** 分区按会话保留：先找当前会话那一份，没有再退回任意一份。 */
function currentOrAny<T extends Element>(selector: string): T | null {
  return (
    document.querySelector<T>(`[data-retained-surface="visible"] ${selector}`) ??
    document.querySelector<T>(selector)
  );
}

describe('会话检视分区槽', () => {
  it('分区可读取当前工作区并据此结束加载态', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    render(
      monitor({
        surfaces: [section({ id: 'workspace-bound', title: '工作区分区' })],
        bridge: okBridge(),
        workspace: { id: 'w1', name: '当前工作区' },
      }),
    );
    await screen.findByTitle('工作区分区');
    const port = handshake('workspace-bound');
    ports.set('workspace-bound', port);
    const response = new Promise<unknown>((resolve) => {
      port.onmessage = (event) => {
        if ((event.data as { kind?: unknown }).kind === 'topos.surface.response') {
          resolve(event.data);
        }
      };
    });
    port.postMessage({
      kind: 'topos.surface.request',
      requestId: 'workspace-current',
      capability: 'workspace.current',
      input: {},
    });
    expect(await response).toEqual({
      kind: 'topos.surface.response',
      requestId: 'workspace-current',
      outcome: { ok: true, value: { workspace: { id: 'w1', name: '当前工作区' } } },
    });
    await report('workspace-bound', { active: false });
    expect(sectionElement('workspace-bound')?.getAttribute('data-section-state')).toBe('ready');
  });

  it('切到别的会话再切回、关右栏再打开：分区仍是同一个 iframe，不再打开会话', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const surface = section({ id: 'per-session', title: '会话分区' });
    const view = render(monitor({ surfaces: [surface], bridge }, [], [], 's1'));
    await screen.findByTitle('会话分区');
    const frame = sectionElement('per-session')?.querySelector('iframe');
    view.rerender(monitor({ surfaces: [surface], bridge }, [], [], 's2'));
    await waitFor(() => expect(opensOf(bridge)).toBe(2));
    expect(frame?.isConnected).toBe(true);
    expect(frame?.closest('[hidden]')).not.toBeNull();
    view.rerender(monitor({ surfaces: [surface], bridge }, [], [], 's1', false));
    view.rerender(monitor({ surfaces: [surface], bridge }, [], [], 's1'));
    expect(sectionElement('per-session')?.querySelector('iframe')).toBe(frame);
    expect(frame?.closest('[hidden]')).toBeNull();
    expect(opensOf(bridge)).toBe(2);
  });

  it('隐藏会话里的分区随当前目录走：插件停用即卸下并吊销，不等续期被拒', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const surface = section({ id: 'per-session', title: '会话分区' });
    const view = render(monitor({ surfaces: [surface], bridge }, [], [], 's1'));
    await screen.findByTitle('会话分区');
    view.rerender(monitor({ surfaces: [surface], bridge }, [], [], 's2'));
    await waitFor(() => expect(opensOf(bridge)).toBe(2));
    expect(document.querySelectorAll('iframe[data-plugin-surface="per-session"]')).toHaveLength(2);

    const disabled = { ...surface, pluginState: 'disabled' as const };
    view.rerender(monitor({ surfaces: [disabled], bridge }, [], [], 's2'));
    expect(document.querySelectorAll('iframe[data-plugin-surface="per-session"]')).toHaveLength(0);
    expect(closedOf(bridge).sort()).toEqual(['session-1', 'session-2']);
  });

  it('隐藏会话里的分区随包摘要变化卸下并吊销；当前会话的按新摘要重开', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const surface = section({ id: 'per-session', title: '会话分区' });
    const catalog = (digest: string) => [{ id: surface.pluginId, digest }];
    const input = (digest: string) => ({ surfaces: [surface], bridge, catalog: catalog(digest) });
    const view = render(monitor(input('sha256:1'), [], [], 's1'));
    await screen.findByTitle('会话分区');
    view.rerender(monitor(input('sha256:1'), [], [], 's2'));
    await waitFor(() => expect(opensOf(bridge)).toBe(2));

    view.rerender(monitor(input('sha256:2'), [], [], 's2'));
    await waitFor(() => expect(opensOf(bridge)).toBe(3));
    expect(closedOf(bridge).sort()).toEqual(['session-1', 'session-2']);
    expect(document.querySelectorAll('iframe[data-plugin-surface="per-session"]')).toHaveLength(1);
  });

  it('隐藏会话里的分区重连后经新桥续期，切回直接显示、不重新打开', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const surface = section({ id: 'per-session', title: '会话分区' });
    const view = render(monitor({ surfaces: [surface], bridge }, [], [], 's1'));
    await screen.findByTitle('会话分区');
    const frame = sectionElement('per-session')?.querySelector('iframe');
    view.rerender(monitor({ surfaces: [surface], bridge }, [], [], 's2'));
    await waitFor(() => expect(opensOf(bridge)).toBe(2));

    view.rerender(monitor({ surfaces: [surface] }, [], [], 's2'));
    const next = okBridge();
    view.rerender(monitor({ surfaces: [surface], bridge: next }, [], [], 's2'));
    await waitFor(() =>
      expect(
        next.call.mock.calls.filter(([method]) => method === 'plugin.surface.renew'),
      ).toHaveLength(2),
    );
    view.rerender(monitor({ surfaces: [surface], bridge: next }, [], [], 's1'));
    expect(sectionElement('per-session')?.querySelector('iframe')).toBe(frame);
    expect(opensOf(next)).toBe(0);
  });

  it('切换工作区后重新打开分区并等待新工作区的答复', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const surface = section({ id: 'changing-workspace', title: '工作区分区' });
    const view = render(
      monitor({ surfaces: [surface], bridge, workspace: { id: 'w1', name: '甲' } }),
    );
    await screen.findByTitle('工作区分区');
    await report('changing-workspace', { active: true, count: 1 });
    const opens = opensOf(bridge);

    view.rerender(monitor({ surfaces: [surface], bridge, workspace: { id: 'w2', name: '乙' } }));
    expect(sectionElement('changing-workspace')?.getAttribute('data-section-state')).toBe(
      'loading',
    );
    await waitFor(() => expect(opensOf(bridge)).toBe(opens + 1));
    await waitFor(() =>
      expect(sectionElement('changing-workspace')?.querySelector('iframe')).not.toBeNull(),
    );
    const port = handshake('changing-workspace');
    const response = new Promise<unknown>((resolve) => {
      port.onmessage = (event) => {
        if ((event.data as { kind?: unknown }).kind === 'topos.surface.response') {
          resolve(event.data);
        }
      };
    });
    port.postMessage({
      kind: 'topos.surface.request',
      requestId: 'new-workspace',
      capability: 'workspace.current',
      input: {},
    });
    expect(await response).toEqual({
      kind: 'topos.surface.response',
      requestId: 'new-workspace',
      outcome: { ok: true, value: { workspace: { id: 'w2', name: '乙' } } },
    });
  });

  it('目录声明的分区按 order 排进 App 自带分区之间，标题在 iframe 外由 App 绘制', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const view = render(
      monitor(
        {
          surfaces: [
            section({ id: 'late', title: '靠后', order: 250 }),
            section({ id: 'early', title: '靠前', order: 50 }),
          ],
          bridge,
        },
        [fileOf('a1')],
      ),
    );

    await waitFor(() => expect(view.container.querySelectorAll('iframe')).toHaveLength(2));
    const order = [
      ...view.container.querySelectorAll('[data-monitor-module], [data-inspector-section]'),
    ].map(
      (element) =>
        element.getAttribute('data-monitor-module') ??
        element.getAttribute('data-inspector-section'),
    );
    expect(order).toEqual(['early', 'outputs', 'late']);
    const early = sectionElement('early');
    const heading = early?.querySelector('h2');
    expect(early?.getAttribute('aria-labelledby')).toBe(heading?.id);
    expect(heading?.closest('iframe')).toBeNull();
    expect(early?.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('计数在界面上报之前不显示，上报后由 App 绘制；就绪后主体高度取上报值', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    render(monitor({ surfaces: [section({ id: 'counted', title: '计数' })], bridge: okBridge() }));
    await screen.findByTitle('计数');

    expect(sectionElement('counted')?.getAttribute('data-section-state')).toBe('loading');
    expect(sectionElement('counted')?.querySelector('[data-inspector-count]')).toBeNull();
    await waitFor(() =>
      expect(sectionElement('counted')?.querySelector('[role="status"]')).not.toBeNull(),
    );

    await report('counted', { count: 4, height: 132 });

    const element = sectionElement('counted');
    expect(element?.getAttribute('data-section-state')).toBe('ready');
    expect(element?.querySelector('[data-inspector-count]')?.textContent).toBe('4');
    expect(element?.querySelector<HTMLElement>('[data-inspector-body]')?.style.height).toBe(
      '132px',
    );
  });

  it('分区自带的占位与其余槽位同样延迟出现：首帧只有标题，持续加载才显示占位（UX S4）', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    render(monitor({ surfaces: [section({ id: 'slow', title: '缓慢' })], bridge: okBridge() }));
    const placeholder = () =>
      sectionElement('slow')?.querySelector('[data-inspector-body] > [role="status"]');

    expect(sectionElement('slow')?.getAttribute('data-section-state')).toBe('loading');
    expect(placeholder()).toBeNull();
    await waitFor(() => expect(placeholder()).not.toBeNull());
  });

  it('when-active 分区自报有内容前不占版面；未答复时整页签只显示一组占位', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const view = render(
      monitor({
        surfaces: [section({ id: 'lazy', title: '按需', visibleWhen: 'when-active' })],
        bridge: okBridge(),
      }),
    );
    await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());

    expect(sectionElement('lazy')?.getAttribute('data-visible')).toBe('false');
    expect(sectionElement('lazy')?.hasAttribute('inert')).toBe(true);
    expect(view.container.querySelector('[data-inspector-pending]')).not.toBeNull();
    expect(view.container.querySelector('[data-monitor-empty]')).toBeNull();

    await report('lazy', { active: false });
    expect(view.container.querySelector('[data-inspector-pending]')).toBeNull();
    expect(view.container.querySelector('[data-monitor-empty]')).not.toBeNull();

    await report('lazy', { active: true });
    expect(sectionElement('lazy')?.getAttribute('data-visible')).toBe('true');
    expect(view.container.querySelector('[data-monitor-empty]')).toBeNull();
  });

  it('打开失败只替换这一个分区，重新加载取新会话并把焦点移到分区标题', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    let fail = true;
    const bridge = bridgeOf(async (surfaceId) => {
      if (surfaceId === 'broken' && fail) {
        throw new Error('open failed');
      }
    });
    const onManagePlugins = vi.fn();
    const user = userEvent.setup();
    render(
      monitor({
        surfaces: [
          section({ id: 'broken', title: '出错', order: 10, visibleWhen: 'when-active' }),
          section({ id: 'fine', title: '正常', order: 20 }),
        ],
        bridge,
        onManagePlugins,
      }),
    );

    await waitFor(() =>
      expect(sectionElement('broken')?.getAttribute('data-section-state')).toBe('failed'),
    );
    const failed = sectionElement('broken');
    expect(failed?.getAttribute('data-visible')).toBe('true');
    expect(failed?.querySelector('[role="alert"]')).not.toBeNull();
    expect(
      failed?.querySelector('[data-inspector-failure]')?.getAttribute('data-inspector-failure'),
    ).toBe('open');
    expect(failed?.querySelector('iframe')).toBeNull();
    expect(sectionElement('fine')?.querySelector('iframe')).not.toBeNull();

    await user.click(
      failed?.querySelector('[data-inspector-action="manage"]') as HTMLButtonElement,
    );
    expect(onManagePlugins).toHaveBeenCalledTimes(1);

    fail = false;
    const opensBefore = bridge.call.mock.calls.length;
    await user.click(
      failed?.querySelector('[data-inspector-action="reload"]') as HTMLButtonElement,
    );
    await waitFor(() => expect(sectionElement('broken')?.querySelector('iframe')).not.toBeNull());
    expect(bridge.call.mock.calls.length).toBe(opensBefore + 1);
    expect(document.activeElement).toBe(sectionElement('broken')?.querySelector('h2'));
  });

  it('握手后一直不上报的分区在统一加载时限后转失败态，其余分区不受影响', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
      render(
        monitor({
          surfaces: [
            section({ id: 'silent', title: '不上报', order: 10 }),
            section({ id: 'fine', title: '正常', order: 20 }),
          ],
          bridge: okBridge(),
        }),
      );
      await waitFor(() => expect(sectionElement('silent')?.querySelector('iframe')).not.toBeNull());
      await waitFor(() => expect(sectionElement('fine')?.querySelector('iframe')).not.toBeNull());
      await report('fine', { count: 2 });
      handshake('silent');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(SURFACE_LOAD_TIMEOUT_MS / 2);
      });
      expect(sectionElement('silent')?.getAttribute('data-section-state')).toBe('loading');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(SURFACE_LOAD_TIMEOUT_MS);
      });
      const silent = sectionElement('silent');
      expect(silent?.getAttribute('data-section-state')).toBe('failed');
      expect(
        silent?.querySelector('[data-inspector-failure]')?.getAttribute('data-inspector-failure'),
      ).toBe('timeout');
      expect(silent?.querySelector('iframe')).toBeNull();
      expect(sectionElement('fine')?.getAttribute('data-section-state')).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });

  it('本次打开期间刚停用的插件：分区移除，底部脚注指向插件页；一开始就停用的不提示', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const onManagePlugins = vi.fn();
    const user = userEvent.setup();
    const bridge = okBridge();
    const live = section({ id: 'owned', title: '归属' });
    const view = render(
      monitor({
        surfaces: [live, section({ id: 'off', title: '早已停用', pluginState: 'disabled' })],
        bridge,
        onManagePlugins,
      }),
    );
    await screen.findByTitle('归属');
    expect(sectionElement('off')).toBeNull();
    expect(view.container.querySelector('[data-inspector-footnote]')).toBeNull();

    view.rerender(
      monitor({
        surfaces: [
          { ...live, pluginState: 'disabled' },
          section({ id: 'off', title: '早已停用', pluginState: 'disabled' }),
        ],
        bridge,
        onManagePlugins,
      }),
    );

    expect(sectionElement('owned')).toBeNull();
    const footnote = view.container.querySelector('[data-inspector-footnote]');
    expect(footnote?.textContent).toContain('归属');
    expect(footnote?.textContent).not.toContain('早已停用');
    await user.click(footnote?.querySelector('button') as HTMLButtonElement);
    expect(onManagePlugins).toHaveBeenCalledTimes(1);
  });

  it('后台服务断连：整页签只提示一次，分区冻结为不可操作并保留计数', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const bridge = okBridge();
    const surfaces = [
      section({ id: 'one', title: '一', order: 10 }),
      section({ id: 'two', title: '二', order: 20 }),
    ];
    const view = render(monitor({ surfaces, bridge }));
    await screen.findByTitle('一');
    await report('one', { count: 2, height: 80 });

    view.rerender(monitor({ surfaces, bridge: undefined }));

    expect(view.container.querySelectorAll('[data-inspector-disconnected]')).toHaveLength(1);
    expect(sectionElement('one')?.hasAttribute('inert')).toBe(true);
    expect(sectionElement('two')?.hasAttribute('inert')).toBe(true);
    expect(sectionElement('one')?.querySelector('[data-inspector-count]')?.textContent).toBe('2');
    expect(sectionElement('one')?.querySelector('iframe')).not.toBeNull();
  });

  /*
   * UX S3b 裁决：检视分区的整组说明与页面型界面的断连说明是同一句（同一来源），不另立一套措辞。
   * 不断言字面，只比两处读出来的是否同一句。
   */
  it('后台服务断连：检视分区那一条说明与页面型界面的断连说明是同一句', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const surfaces = [section({ id: 'one', title: '一' })];
    const view = render(monitor({ surfaces, bridge: okBridge() }));
    await screen.findByTitle('一');
    view.rerender(monitor({ surfaces, bridge: undefined }));
    const inspectorNotice = view.container.querySelector('[data-inspector-disconnected]');

    const page = {
      ...section({ id: 'page', title: '页面' }),
      slot: 'route' as const,
      layout: 'page' as const,
    };
    const host = render(<PluginSurfaceHost active bridge={okBridge()} surface={page} />);
    await waitFor(() => expect(host.container.querySelector('iframe')).not.toBeNull());
    host.rerender(<PluginSurfaceHost active bridge={undefined} surface={page} />);
    const pageNotice = host.container.querySelector('[data-surface-state="disconnected"]');

    expect(pageNotice?.textContent).toBeTruthy();
    expect(inspectorNotice?.getAttribute('role')).toBe('status');
    expect(inspectorNotice?.textContent).toBe(pageNotice?.textContent);
  });

  /*
   * 断连越过有效期再重连（design「断连与重连」失效表）：断连期间不得经已断开的桥续期或重开，
   * 重连后经新桥续期，宿主因已过期拒绝即作废重开；分区恢复，不停在失败态，用户无需点「重新加载」。
   */
  it('后台服务断连越过有效期后重连：分区经新桥重开并恢复，不停在失败态', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const host = expiringHost();
      const surfaces = [section({ id: 'lease', title: '租约分区' })];
      const first = host.bridge();
      const view = render(monitor({ surfaces, bridge: first }));
      await settleFake();
      await reportFake('lease', { count: 1 });
      expect(sectionElement('lease')?.getAttribute('data-section-state')).toBe('ready');

      host.disconnect(first);
      view.rerender(monitor({ surfaces, bridge: undefined }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(EXPIRING_TTL + 30_000);
      });
      await settleFake();

      const next = host.bridge();
      view.rerender(monitor({ surfaces, bridge: next }));
      await settleFake();

      expect(sectionElement('lease')?.getAttribute('data-section-state')).not.toBe('failed');
      expect(host.opensOn(next)).toBe(1);
      expect(sectionElement('lease')?.querySelector('iframe')?.src).toContain('/opaque-2/');
    } finally {
      vi.useRealTimers();
    }
  });

  /*
   * 让位（design §23.22）：分区报了 `absorbsActivity` 且可见时，「任务」分区不再重复它所属插件的
   * 活动行；与它无依赖关系的插件的行照常在——插件不能借这一格藏别人的行。
   */
  it('分区报了替活动行说话且可见时，任务分区让出它所属插件的行，别家的行照常在', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const owner = '@fixture/section-owner';
    const surfaces = [section({ id: 'absorbing', title: '替身', visibleWhen: 'when-active' })];
    const own = activityRows([{ key: 'a', owner, status: 'running' }]);
    const bridge = okBridge();
    const view = render(monitor({ surfaces, bridge }, [], own));
    await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());
    expect(view.container.querySelector('[data-monitor-module="tasks"]')).not.toBeNull();

    // 可见、但明说不替活动行说话：照常在。
    await report('absorbing', { active: true, absorbsActivity: false });
    expect(view.container.querySelector('[data-monitor-module="tasks"]')).not.toBeNull();

    await report('absorbing', { active: true, absorbsActivity: true });
    expect(view.container.querySelector('[data-monitor-module="tasks"]')).toBeNull();

    const others = activityRows([{ key: 'b', owner: '@fixture/unrelated', status: 'running' }]);
    view.rerender(monitor({ surfaces, bridge }, [], [...own, ...others]));
    expect(view.container.querySelector('[data-monitor-module="tasks"]')).not.toBeNull();

    await report('absorbing', { active: false, absorbsActivity: true });
    view.rerender(monitor({ surfaces, bridge }, [], own));
    expect(view.container.querySelector('[data-monitor-module="tasks"]')).not.toBeNull();
  });
});

const EXPIRING_TTL = 300_000;

/**
 * 带有效期的假宿主：断开的桥上任何调用立即失败（同通道关闭后的 rpc 客户端）；续期按此刻是否
 * 已过有效期决定延长还是拒绝。
 */
function expiringHost() {
  const expiries = new Map<string, number>();
  const dead = new Set<unknown>();
  const opens = new Map<unknown, number>();
  let issued = 0;
  const host = {
    disconnect: (bridge: unknown) => dead.add(bridge),
    opensOn: (bridge: unknown) => opens.get(bridge) ?? 0,
    bridge() {
      const bridge = {
        previewOrigin: 'http://127.0.0.1:43110',
        call: async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
          if (dead.has(bridge)) {
            throw new Error('连接已关闭');
          }
          const token = String(params?.sessionToken);
          if (method === 'plugin.surface.renew') {
            if (Date.now() >= (expiries.get(token) ?? 0)) {
              throw Object.assign(new Error('rejected'), {
                data: { code: 'PLUGIN_SURFACE_RENEWAL_REJECTED', reason: 'expired' },
              });
            }
            expiries.set(token, Date.now() + EXPIRING_TTL);
            return { expiresAt: expiries.get(token) };
          }
          if (method !== 'plugin.surface.open') {
            return {};
          }
          issued += 1;
          opens.set(bridge, host.opensOn(bridge) + 1);
          const sessionToken = `session-${String(issued)}`;
          expiries.set(sessionToken, Date.now() + EXPIRING_TTL);
          return {
            path: `/plugin-surface/opaque-${String(issued)}/dist/section.html`,
            nonce: `nonce-${String(params?.surfaceId)}`,
            sessionToken,
            generation: 1,
            expiresAt: expiries.get(sessionToken),
          };
        },
      };
      return bridge;
    },
  };
  return host;
}

/** 假时钟下不能用 waitFor：推进几轮微任务与零时长定时器让提交落定。 */
async function settleFake(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function reportFake(surfaceId: string, summary: Record<string, unknown>): Promise<void> {
  const port = ports.get(surfaceId) ?? handshake(surfaceId);
  ports.set(surfaceId, port);
  port.postMessage({
    kind: 'topos.surface.request',
    requestId: `report-${String((reports += 1))}`,
    capability: 'surface.report',
    input: summary,
  });
  await settleFake();
}

function closedOf(bridge: { readonly call: { readonly mock: { readonly calls: unknown[][] } } }) {
  return bridge.call.mock.calls
    .filter(([method]) => method === 'plugin.surface.close')
    .map(([, params]) => String((params as { sessionToken?: unknown }).sessionToken));
}

function opensOf(bridge: { readonly call: { readonly mock: { readonly calls: unknown[][] } } }) {
  return bridge.call.mock.calls.filter(([method]) => method === 'plugin.surface.open').length;
}
