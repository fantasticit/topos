/**
 * **Wire**：会话检视分区槽真的接进了 App 的检视列。目录里一个 App 从未见过的合成插件
 * 声明了一个 conversation-inspector 分区，不改 App 就出现在「任务监控」页签；插件停用后
 * 分区撤下、底部脚注指向「插件」页。路径：`plugin.list` → 目录解析 → `AppWorkspace`
 * → `ConversationWorkspace` → `ConversationInspector` → `ConversationMonitor`。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

function catalog(state: 'active' | 'disabled') {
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
          slot: 'conversation-inspector',
          layout: 'inline',
          lifecycle: 'runtime',
          order: 150,
          visibleWhen: 'always',
        },
      ],
    },
  ];
}

function hostWith(state: { current: 'active' | 'disabled' }) {
  const host = createFakeHost();
  Object.defineProperty(host, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
  const original = host.call.bind(host);
  const opened: Array<Record<string, unknown> | undefined> = [];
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
      return catalog(state.current);
    }
    if (method === 'plugin.surface.open') {
      opened.push(params);
      return {
        path: '/plugin-surface/opaque/dist/section.html',
        nonce: 'section-nonce',
        sessionToken: 'section-session',
        generation: 1,
      };
    }
    return original(method, params);
  };
  return Object.assign(host, { opened });
}

describe('会话检视分区槽接进 App 检视列', () => {
  it('目录声明的分区不改 App 即出现在「任务监控」页签，标题由 App 绘制', async () => {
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
