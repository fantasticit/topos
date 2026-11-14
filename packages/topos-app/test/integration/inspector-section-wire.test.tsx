/**
 * **Wire**：会话检视分区槽真的接进了 App 的检视列。目录里一个 App 从未见过的合成插件
 * 声明了一个 conversation-inspector 分区，不改 App 就出现在「任务监控」页签；插件停用后
 * 分区撤下、底部脚注指向「插件」页。路径：`plugin.list` → 目录解析 → `AppWorkspace`
 * → `ConversationWorkspace` → `ConversationInspector` → `ConversationMonitor`。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

const NativeMessageChannel = globalThis.MessageChannel;

class TestPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  peer?: TestPort;
  postMessage(data: unknown): void {
    queueMicrotask(() => this.peer?.onmessage?.({ data } as MessageEvent));
  }
  start(): void {}
  close(): void {}
}

class TestMessageChannel {
  readonly port1 = new TestPort();
  readonly port2 = new TestPort();
  constructor() {
    this.port1.peer = this.port2;
    this.port2.peer = this.port1;
  }
}

/**
 * 同级重复 key 不是无害的告警：键一变，React 会把同键的旧节点留成脱离树的 DOM。
 * 这里的整机路径会穿过起始页与换会话，所以把「同 key」告警当失败。
 */
let consoleError: ReturnType<typeof vi.spyOn> | undefined;

beforeEach(() => {
  consoleError = vi.spyOn(console, 'error');
});

afterEach(() => {
  cleanup();
  globalThis.MessageChannel = NativeMessageChannel;
  const duplicateKeys = (consoleError?.mock.calls ?? []).filter((call) =>
    call.some((part) => String(part).includes('same key')),
  );
  consoleError?.mockRestore();
  expect(duplicateKeys).toEqual([]);
});

function catalog(state: 'active' | 'disabled', tab = false) {
  return [
    {
      id: '@fixture/section-owner',
      version: '0.0.1',
      digest: 'sha256:section-owner',
      source: 'bundled',
      state,
      capability: { title: '分区夹具', description: '合成插件夹具。', icon: null },
      topics: ['fixture.updates'],
      surfaces: [
        {
          id: 'fixture-section',
          title: '夹具分区',
          icon: 'list',
          slot: tab ? 'conversation-tab' : 'conversation-inspector',
          layout: tab ? 'page' : 'inline',
          lifecycle: 'runtime',
          ...(tab ? {} : { order: 150, visibleWhen: 'always' }),
        },
      ],
    },
  ];
}

function hostWith(state: { current: 'active' | 'disabled' }, tab = false) {
  const host = createFakeHost();
  Object.defineProperty(host, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
  const original = host.call.bind(host);
  const opened: Array<Record<string, unknown> | undefined> = [];
  const closed: string[] = [];
  const sessions = ['a', 'b'];
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return { currentId: 'p1', profiles: [{ id: 'p1', displayName: '主模型' }] };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'plugin.list') {
      return catalog(state.current, tab);
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return sessions.map((sessionId) => ({
        sessionId,
        workspaceId: 'main',
        phase: 'idle',
        pendingRequests: [],
      }));
    }
    if (method === 'session.archive') {
      sessions.splice(sessions.indexOf(String(params?.sessionId)), 1);
      return {};
    }
    if (method === 'plugin.surface.close') {
      closed.push(String(params?.sessionToken));
      return { closed: true };
    }
    if (method === 'plugin.surface.open') {
      opened.push(params);
      return {
        path: '/plugin-surface/opaque/dist/section.html',
        nonce: 'section-nonce',
        // 第一枚沿用固定值（上面那条握手用例按它对答），之后每次签发带序号，便于分辨吊销的是哪一份。
        sessionToken:
          opened.length === 1 ? 'section-session' : `section-session-${String(opened.length)}`,
        generation: 1,
      };
    }
    return original(method, params);
  };
  return Object.assign(host, { opened, closed });
}

describe('会话检视分区槽接进 App 检视列', () => {
  it('独立页签通过键盘打开，且不占用任务监控分区', async () => {
    const host = hostWith({ current: 'active' }, true);
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-inspector-toggle]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    const tab = await waitFor(() => {
      const element = document.querySelector(
        '[data-inspector-tab="plugin:@fixture/section-owner:fixture-section"]',
      );
      expect(element).not.toBeNull();
      return element as HTMLButtonElement;
    });
    expect(host.opened).toEqual([]);
    const monitor = document.querySelector('[data-inspector-tab="monitor"]') as HTMLButtonElement;
    fireEvent.keyDown(monitor, { key: 'ArrowRight' });
    await waitFor(() => expect(tab.getAttribute('aria-selected')).toBe('true'));
    await waitFor(() =>
      expect(
        document.getElementById(tab.getAttribute('aria-controls') ?? '')?.querySelector('iframe'),
      ).not.toBeNull(),
    );
    expect(document.querySelector('#inspector-panel-monitor iframe')).toBeNull();
  });

  it('目录声明的分区不改 App 即出现在「任务监控」页签，标题由 App 绘制', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const host = hostWith({ current: 'active' });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-inspector-toggle]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);

    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-inspector-section="fixture-section"] iframe[sandbox="allow-scripts"]',
        ),
      ).not.toBeNull(),
    );
    const section = document.querySelector('[data-inspector-section="fixture-section"]');
    expect(section?.closest('#inspector-panel-monitor')).not.toBeNull();
    expect(section?.querySelector('h2')?.textContent).toBe('夹具分区');
    expect(host.opened).toContainEqual({
      pluginId: '@fixture/section-owner',
      surfaceId: 'fixture-section',
    });
    const frame = section?.querySelector('iframe');
    if (frame?.contentWindow === null || frame === null || frame === undefined) {
      throw new Error('分区界面未打开。');
    }
    const post = vi.spyOn(frame.contentWindow, 'postMessage');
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
    const port = (post.mock.calls.at(-1) as unknown as [unknown, unknown, TestPort[]])?.[2]?.[0];
    if (port === undefined) {
      throw new Error('分区握手没有交付端口。');
    }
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
      outcome: { ok: true, value: { workspace: { id: 'main', name: 'main' } } },
    });
  });

  it('关右栏时分区隐藏而不卸载；再打开仍是同一个 iframe，不再打开会话', async () => {
    const host = hostWith({ current: 'active' });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-inspector-toggle]')).not.toBeNull());
    const toggle = () =>
      fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    const frame = () => document.querySelector('[data-inspector-section="fixture-section"] iframe');
    toggle();
    await waitFor(() => expect(frame()).not.toBeNull());
    const first = frame();

    toggle();
    await waitFor(() => expect(frame()?.closest('[hidden]')).not.toBeNull());
    expect(frame()).toBe(first);
    expect(frame()?.closest('[inert]')).not.toBeNull();

    toggle();
    await waitFor(() => expect(frame()?.closest('[hidden]')).toBeNull());
    expect(frame()).toBe(first);
    expect(host.opened).toHaveLength(1);
  });

  it('新建对话（回到起始页）再回到原会话：分区仍是同一个 iframe，不再打开会话', async () => {
    const host = hostWith({ current: 'active' });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-inspector-toggle]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    const frame = () => document.querySelector('[data-inspector-section="fixture-section"] iframe');
    await waitFor(() => expect(frame()).not.toBeNull());
    const first = frame();

    fireEvent.click(document.querySelector('[data-new-task]') as HTMLElement);
    await waitFor(() =>
      expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('launchpad'),
    );
    expect(frame()).toBe(first);
    expect(frame()?.closest('[hidden]')).not.toBeNull();

    fireEvent.click(document.querySelector('[data-session="a"]') as HTMLElement);
    await waitFor(() =>
      expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('transcript'),
    );
    // 右栏开合是否随换会话复位不归这条用例管：没开着就打开它。
    if (
      document.querySelector('[data-work-area]')?.getAttribute('data-inspector-open') !== 'true'
    ) {
      fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    }
    await waitFor(() => expect(frame()?.closest('[hidden]')).toBeNull());
    expect(frame()).toBe(first);
    expect(host.opened).toHaveLength(1);
  });

  it('归档一个会话：它保留着的分区立即卸下并吊销，其余会话的不受影响', async () => {
    const host = hostWith({ current: 'active' });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-inspector-toggle]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    const frames = () =>
      document.querySelectorAll('[data-inspector-section="fixture-section"] iframe');
    await waitFor(() => expect(frames()).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-session="b"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-session="b"]') as HTMLElement);
    if (
      document.querySelector('[data-work-area]')?.getAttribute('data-inspector-open') !== 'true'
    ) {
      fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    }
    await waitFor(() => expect(frames()).toHaveLength(2));

    fireEvent.click(document.querySelector('[data-archive-session="a"]') as HTMLElement);
    await waitFor(() => expect(frames()).toHaveLength(1));
    // 吊销经桥异步送达宿主：卸下与送达不在同一拍，按送达等。
    await waitFor(() => expect(host.closed).toEqual(['section-session']));
  });

  it('插件停用后分区撤下并出现指向「插件」页的脚注', async () => {
    const state = { current: 'active' as 'active' | 'disabled' };
    const host = hostWith(state);
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-inspector-toggle]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    await waitFor(() =>
      expect(document.querySelector('[data-inspector-section="fixture-section"]')).not.toBeNull(),
    );

    state.current = 'disabled';
    await act(async () => {
      host.emit({ type: 'catalog', change: 'plugins' });
    });
    await waitFor(() =>
      expect(document.querySelector('[data-inspector-section="fixture-section"]')).toBeNull(),
    );
    const footnote = document.querySelector('[data-inspector-footnote]');
    expect(footnote?.textContent).toContain('夹具分区');
    fireEvent.click(footnote?.querySelector('button') as HTMLElement);
    await waitFor(() =>
      expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('plugins'),
    );
  });
});
