import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('知识库只靠插件目录进入隔离 iframe，不再加载 app 内页面组件', async () => {
  const bridge = createFakeHost();
  Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
  const inner = bridge.call.bind(bridge);
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@topos/plugin-wiki',
          version: '0.0.1',
          digest: 'sha256:wiki',
          source: 'bundled',
          state: 'active',
          capability: { title: '知识库', description: '工作区知识库。', icon: null },
          surfaces: [
            {
              id: 'wiki',
              title: '知识库',
              icon: 'book-open',
              slot: 'route',
              layout: 'page',
              lifecycle: 'runtime',
            },
          ],
        },
      ];
    }
    if (method === 'plugin.surface.open') {
      return {
        path: '/plugin-surface/opaque/dist/surface-app/index.html',
        nonce: 'wiki-nonce',
        sessionToken: 'wiki-session',
        generation: 1,
      };
    }
    if (method === 'desktop.settings') {
      return { displayName: '使用者', nameSkipped: true };
    }
    return inner(method, params);
  });
  bridge.call = call;

  const { container } = render(<App bridge={bridge} initial={initialState()} />);
  const nav = await waitFor(() => {
    const node = container.querySelector('[data-nav-route="wiki"]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(nav);

  await waitFor(() => {
    const frame = container.querySelector('iframe[data-plugin-surface="wiki"]');
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame?.getAttribute('src')).toContain('/dist/surface-app/index.html');
  });
  expect(call).toHaveBeenCalledWith('plugin.surface.open', {
    pluginId: '@topos/plugin-wiki',
    surfaceId: 'wiki',
  });
});
