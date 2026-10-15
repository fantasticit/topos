import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('未知夹具插件只靠 plugin.list 即可出现入口并进入隔离面板', async () => {
  const bridge = createFakeHost();
  Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
  const inner = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/unseen-plugin',
          version: '1.0.0',
          digest: 'sha256:fixture',
          source: 'bundled',
          state: 'active',
          capability: { title: '未知夹具', description: '无 App 注册代码。', icon: null },
          surfaces: [
            {
              id: 'fixture-route',
              title: '夹具页面',
              icon: 'puzzle',
              slot: 'route',
              layout: 'workspace',
              lifecycle: 'runtime',
            },
            {
              id: 'fixture-settings',
              title: '夹具设置',
              icon: 'settings',
              slot: 'settings',
              layout: 'panel',
              lifecycle: 'management',
            },
          ],
        },
      ];
    }
    if (method === 'plugin.surface.open') {
      return {
        path: '/plugin-surface/opaque/dist/surface.html',
        nonce: 'surface-nonce',
        sessionToken: 'surface-session',
        generation: 1,
      };
    }
    if (method === 'desktop.settings') {
      return { displayName: '使用者', nameSkipped: true };
    }
    return inner(method, params);
  };

  const { container } = render(<App bridge={bridge} initial={initialState()} />);
  const more = await waitFor(() => {
    const node = container.querySelector('[data-nav-more]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(more);
  const nav = await waitFor(() => {
    const node = document.querySelector('[data-nav-route="fixture-route"]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(nav);

  await waitFor(() => {
    const frame = container.querySelector('iframe[data-plugin-surface="fixture-route"]');
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame?.getAttribute('src')).toContain('/plugin-surface/opaque/dist/surface.html');
  });

  const plugins = await waitFor(() => {
    const node = container.querySelector('[data-nav="catalog"]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(plugins);
  const settings = await waitFor(() => {
    const node = container.querySelector('[data-plugin-settings-open="@fixture/unseen-plugin"]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.click(settings);
  await waitFor(() => {
    expect(document.querySelector('iframe[data-plugin-surface="fixture-settings"]')).not.toBeNull();
  });
});
