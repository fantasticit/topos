/**
 * **接线**：宿主推来一个本机网页，预览区真的立起那一格（`topos-preview-open-url` D1）。
 *
 * ## 为什么必须有这一份
 *
 * 单元那一层守得很密——信封重建、可见性判据、面板组件各有用例。但独立评审实测：把装配
 * 线剪断三处（`AppWorkspace` 不再往下传、预览列那一支恒不渲染、开文件时不再让网页让位），
 * **整包 3312 条一条都不红**。三个零件各自都对，没有任何一条用例说它们接在一起了。
 *
 * `control/rules/tdd-workflow.md` 的 Wire：本仓出过"有实现、有用例、有导出、全仓零调用者"的事故，
 * 而 `ux-design-principles` §4.1 记着的那次更接近——互斥逻辑判据恒假、一次都没触发，
 * 而组件孤立态的用例全绿。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';

import { createFakeHost } from '../fake-host.js';

const URL = 'http://127.0.0.1:56417/?doc=demo';

afterEach(() => {
  cleanup();
  delete (window as { __TAURI__?: unknown }).__TAURI__;
});

/** 起一台界面，走到一条会话的转录页上——预览区只在那一屏立得起来。 */
async function openedSession() {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const fallback = await original(method, params);
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return {
        channels: [
          {
            id: 'c1',
            displayName: '本地渠道',
            baseUrl: 'http://127.0.0.1:11434/v1',
            protocol: 'openai-compatible',
            auth: 'none',
            apiKeySet: false,
          },
        ],
        profiles: [
          {
            id: 'p1',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: '主模型',
            remoteModelId: 'local-model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: ['默认对话模型'],
          },
        ],
        currentId: 'p1',
      };
    }
    if (method === 'desktop.settings') {
      return { displayName: '测试用户', workspaceId: 'main' };
    }
    return fallback;
  };
  render(<App bridge={host} />);
  await waitFor(() => {
    expect(host.calls.some((item) => item.method === 'workspace.list')).toBe(true);
  });
  const form = document.querySelector('form');
  const input = document.querySelector('[name="text"]');
  if (form === null || input === null) {
    throw new Error('起始页上没有输入框');
  }
  (input as HTMLInputElement).value = '开工';
  fireEvent.submit(form);
  await waitFor(() => {
    expect(host.calls.some((item) => item.method === 'session.submit')).toBe(true);
  });
  const sessionId = host.attached.at(-1);
  if (sessionId === undefined) {
    throw new Error('没有订上任何会话');
  }
  return { host, sessionId };
}

function pane(): Element | null {
  // 关右栏是隐藏不卸载（插件分区保留）：只算此刻看得见的那一格。
  const found = document.querySelector('[data-page-preview]');
  return found !== null && found.closest('[hidden]') === null ? found : null;
}

describe('本机网页一路走到预览区', () => {
  it('桌面端点击聊天里的本机链接时，右侧预览打开且系统浏览器不启动', async () => {
    const invoke = vi.fn(async (_command: string, _args?: unknown) => undefined);
    (window as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke } };
    const { host, sessionId } = await openedSession();
    host.emit({
      type: 'frame',
      sessionId,
      frame: {
        v: 2,
        runId: 'link-run',
        seq: 1,
        ts: 1,
        kind: 'event',
        event: { type: 'message.delta', channel: 'answer', text: `[查看网页](${URL})` },
      },
    });

    await waitFor(() => {
      expect(document.querySelector('a[data-md-link]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('a[data-md-link]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-page-preview] iframe')?.getAttribute('src')).toBe(URL);
    });
    expect(invoke.mock.calls.some(([command]) => command === 'open_external')).toBe(false);
  });

  it('宿主推来地址，那一格立起来并加载它', async () => {
    const { host, sessionId } = await openedSession();

    expect(pane()).toBeNull();
    host.emit({ type: 'preview', sessionId, url: URL });

    await waitFor(() => {
      expect(pane()).not.toBeNull();
    });
    expect(document.querySelector('[data-page-preview] iframe')?.getAttribute('src')).toBe(URL);
  });

  /**
   * **点关闭之后它不自己回来。** 判据落在"用户关掉的是第几次打开"上，而这条路要真的
   * 从按钮点下去走一遍——`dismiss` 是从组件回调经导航状态到可见性判据的一整条线。
   */
  it('关掉之后不再自己出现', async () => {
    const { host, sessionId } = await openedSession();
    host.emit({ type: 'preview', sessionId, url: URL });
    await waitFor(() => {
      expect(pane()).not.toBeNull();
    });

    const close = document.querySelector('[data-inspector-close]');
    if (close === null) {
      throw new Error('这一格上没有关闭按钮');
    }
    fireEvent.click(close);

    await waitFor(() => {
      expect(pane()).toBeNull();
    });
  });

  /** **再推一次要立回来**，哪怕地址一模一样——扩展能力重跑一遍是常事。 */
  it('关掉之后再推一次，同一个地址也立回来', async () => {
    const { host, sessionId } = await openedSession();
    host.emit({ type: 'preview', sessionId, url: URL });
    await waitFor(() => {
      expect(pane()).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-inspector-close]') as Element);
    await waitFor(() => {
      expect(pane()).toBeNull();
    });

    host.emit({ type: 'preview', sessionId, url: URL });

    await waitFor(() => {
      expect(pane()).not.toBeNull();
    });
  });

  /** **别条会话的网页不画到这条会话右边**（spec 场景 7 的作用域那一半）。 */
  it('别条会话的地址不立在这一屏', async () => {
    const { host, sessionId } = await openedSession();

    host.emit({ type: 'preview', sessionId: `${sessionId}-另一条`, url: URL });

    await waitFor(() => {
      expect(host.calls.length).toBeGreaterThan(0);
    });
    expect(pane()).toBeNull();
  });
});
