import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { FIRST_PAINT_KEY } from '@/app/bootstrap/first-paint.js';
import { initialState } from '@/app/composition/app-state.js';
import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

beforeEach(() => {
  localStorage.clear();
});

const mainOf = () => document.querySelector('[data-main]')?.getAttribute('data-main');

describe('已撤下的路由不渲染空白（场景 7.1）', () => {
  it('目录问完之后，不在目录里的旧路由 id 回落到起始页', async () => {
    render(
      <App bridge={createFakeHost()} initial={{ ...initialState(), route: 'removed-page' }} />,
    );

    await waitFor(() => expect(mainOf()).toBe('launchpad'));
  });

  it('目录还没问完时不动路由：不能把一个晚到的插件页误判成已撤下', () => {
    const host = createFakeHost();
    host.call = () => new Promise(() => undefined);
    render(<App bridge={host} initial={{ ...initialState(), route: 'removed-page' }} />);

    expect(mainOf()).toBe('removed-page');
  });

  it('目录里有的 route 界面保持原路由', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) =>
      method === 'plugin.list'
        ? [
            {
              id: '@fixture/sample-route',
              version: '0.0.1',
              digest: 'sha256:sample-route',
              source: 'bundled',
              state: 'active',
              capability: { title: '示例插件甲', description: '夹具。', icon: null },
              surfaces: [
                {
                  id: 'sample-route',
                  title: '示例插件甲',
                  icon: 'squares-four',
                  slot: 'route',
                  layout: 'page',
                  lifecycle: 'runtime',
                },
              ],
            },
          ]
        : inner(method, params);
    render(<App bridge={host} initial={{ ...initialState(), route: 'sample-route' }} />);

    // 目录到达的可见标志：该插件的入口（缺省放置）出现在「更多」里。
    await waitFor(() => expect(document.querySelector('[data-nav-more]')).not.toBeNull());
    expect(mainOf()).toBe('sample-route');
  });
});

describe('首屏预涂提示里的旧入口（场景 7.2）', () => {
  it('宿主回话之后，缓存里残留的旧入口被目录真相替换', async () => {
    localStorage.setItem(
      FIRST_PAINT_KEY,
      JSON.stringify({
        scheme: 'light',
        surfaces: [{ id: 'removed-page', title: '旧入口', icon: 'book-open' }],
      }),
    );
    render(<App bridge={createFakeHost()} />);

    await waitFor(() =>
      expect(document.querySelector('[data-nav-route="removed-page"]')).toBeNull(),
    );
  });
});
