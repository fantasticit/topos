import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useSidebarBrowser } from '@/app/composition/use-sidebar-browser.js';

describe('固定浏览器状态', () => {
  it('接收宿主地址并在事件消失后保留当前网页', () => {
    const page = { sessionId: 's1', url: 'http://127.0.0.1:4173/', opened: 1 };
    const view = renderHook(
      ({ requestedPage }) => useSidebarBrowser({ sessionId: 's1', requestedPage }),
      { initialProps: { requestedPage: page as typeof page | null } },
    );

    expect(view.result.current.url).toBe(page.url);
    view.rerender({ requestedPage: null });
    expect(view.result.current.url).toBe(page.url);
  });

  it('用户提交地址后可以前进和后退', () => {
    const view = renderHook(() => useSidebarBrowser({ sessionId: 's1', requestedPage: null }));

    act(() => view.result.current.setAddress('192.0.2.10/one'));
    act(() => view.result.current.submit());
    act(() => view.result.current.setAddress('192.0.2.10/two'));
    act(() => view.result.current.submit());
    expect(view.result.current.url).toBe('https://192.0.2.10/two');

    act(() => view.result.current.back());
    expect(view.result.current.url).toBe('https://192.0.2.10/one');
    act(() => view.result.current.forward());
    expect(view.result.current.url).toBe('https://192.0.2.10/two');
  });

  it('切换会话会清空上一条会话的浏览状态', () => {
    const view = renderHook(
      ({ sessionId }) => useSidebarBrowser({ sessionId, requestedPage: null }),
      { initialProps: { sessionId: 's1' as string | null } },
    );
    act(() => view.result.current.setAddress('192.0.2.10'));
    act(() => view.result.current.submit());

    view.rerender({ sessionId: 's2' });

    expect(view.result.current.url).toBeNull();
    expect(view.result.current.address).toBe('');
  });

  it('新会话推来相同地址时仍重新建立该会话的浏览状态', () => {
    const first = { sessionId: 's1', url: 'http://127.0.0.1:4173/', opened: 1 };
    const view = renderHook(
      ({ sessionId, requestedPage }) => useSidebarBrowser({ sessionId, requestedPage }),
      { initialProps: { sessionId: 's1', requestedPage: first } },
    );

    view.rerender({ sessionId: 's2', requestedPage: { ...first, sessionId: 's2' } });

    expect(view.result.current.url).toBe(first.url);
    expect(view.result.current.revision).toBe(1);
  });

  it('旧宿主事件短暂消失后重现不会覆盖用户后续打开的网页', () => {
    const page = { sessionId: 's1', url: 'http://127.0.0.1:4173/', opened: 1 };
    const view = renderHook(
      ({ requestedPage }) => useSidebarBrowser({ sessionId: 's1', requestedPage }),
      { initialProps: { requestedPage: page as typeof page | null } },
    );
    act(() => view.result.current.setAddress('192.0.2.10/manual'));
    act(() => view.result.current.submit());

    view.rerender({ requestedPage: null });
    view.rerender({ requestedPage: page });

    expect(view.result.current.url).toBe('https://192.0.2.10/manual');
  });

  it('同一地址的新宿主事件仍触发一次重新加载', () => {
    const page = { sessionId: 's1', url: 'http://127.0.0.1:4173/', opened: 1 };
    const view = renderHook(
      ({ requestedPage }) => useSidebarBrowser({ sessionId: 's1', requestedPage }),
      { initialProps: { requestedPage: page } },
    );
    const revision = view.result.current.revision;

    view.rerender({ requestedPage: { ...page, opened: 2 } });

    expect(view.result.current.url).toBe(page.url);
    expect(view.result.current.revision).toBeGreaterThan(revision);
  });

  it('会话切换的第一次渲染就不暴露上一条会话的地址', () => {
    const rendered: Array<string | null> = [];
    const view = renderHook(
      ({ sessionId }) => {
        const browser = useSidebarBrowser({ sessionId, requestedPage: null });
        rendered.push(browser.url);
        return browser;
      },
      { initialProps: { sessionId: 's1' } },
    );
    act(() => view.result.current.setAddress('192.0.2.10/private'));
    act(() => view.result.current.submit());
    rendered.length = 0;

    view.rerender({ sessionId: 's2' });

    expect(rendered[0]).toBeNull();
  });
});
