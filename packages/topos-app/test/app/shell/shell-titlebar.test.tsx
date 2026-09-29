import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(cleanup);

describe('桌面标题栏承载窗口级入口', () => {
  it('折栏与搜索固定在整窗标题栏，不再属于侧栏内容', () => {
    render(<App initial={{ ...initialState(), workspaceId: 'w1' }} />);

    const titlebar = document.querySelector('[data-shell-titlebar]');
    const sidebar = document.querySelector('[data-sidebar]');
    const toggle = document.querySelector('[data-collapse-sidebar]');
    const search = document.querySelector('[data-session-search-toggle]');

    expect(titlebar).not.toBeNull();
    expect(titlebar?.contains(toggle)).toBe(true);
    expect(titlebar?.contains(search)).toBe(true);
    expect(sidebar?.contains(toggle)).toBe(false);
    expect(sidebar?.contains(search)).toBe(false);
  });

  it('顶部入口继续驱动原来的折栏与命令面板行为', () => {
    render(<App initial={{ ...initialState(), workspaceId: 'w1' }} />);

    fireEvent.click(document.querySelector('[data-collapse-sidebar]') as Element);
    expect(document.querySelector('[data-sidebar]')?.getAttribute('data-collapsed')).toBe('true');

    fireEvent.click(document.querySelector('[data-session-search-toggle]') as Element);
    expect(document.querySelector('[data-palette]')).not.toBeNull();
  });
});
