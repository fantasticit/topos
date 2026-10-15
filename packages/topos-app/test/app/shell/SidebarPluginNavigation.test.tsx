import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SidebarPluginNavigation,
  type SidebarPluginNavItem,
} from '@/app/shell/SidebarPluginNavigation.js';

afterEach(cleanup);

const items: readonly SidebarPluginNavItem[] = [
  { id: 'plugin:@fixture/a/files', title: '文件', icon: null, primary: true },
  { id: 'plugin:@fixture/b/agents', title: '智能体', icon: null },
  { id: 'plugin:@fixture/c/gallery', title: '图集', icon: null },
];

function renderNav(props: Partial<Parameters<typeof SidebarPluginNavigation>[0]> = {}) {
  const onSelect = vi.fn();
  render(
    <SidebarPluginNavigation
      items={items}
      activeRoute="home"
      collapsed={false}
      onSelect={onSelect}
      {...props}
    />,
  );
  return onSelect;
}

function moreButton(): HTMLElement | null {
  return document.querySelector('[data-nav-more="true"]');
}

describe('SidebarPluginNavigation', () => {
  it('primary 入口留在一级，其余只进「更多」菜单', () => {
    renderNav();

    const topLevel = [...document.querySelectorAll('[data-nav-route]')].map((node) =>
      node.getAttribute('data-nav-route'),
    );
    expect(topLevel).toEqual(['plugin:@fixture/a/files']);
    expect(moreButton()?.getAttribute('aria-expanded')).toBe('false');
  });

  it('没有非 primary 入口时不出现「更多」', () => {
    renderNav({ items: items.filter((item) => item.primary === true) });

    expect(moreButton()).toBeNull();
  });

  it('打开菜单列出全部溢出入口，选中后回调路由并收起菜单', async () => {
    const onSelect = renderNav();
    const more = moreButton();
    if (more === null) {
      throw new Error('缺少更多入口');
    }

    fireEvent.click(more);
    const menuItems = await screen.findAllByRole('menuitem');
    expect(menuItems.map((node) => node.getAttribute('data-nav-route'))).toEqual([
      'plugin:@fixture/b/agents',
      'plugin:@fixture/c/gallery',
    ]);
    expect(more.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(menuItems[1] as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith('plugin:@fixture/c/gallery');
    await waitFor(() => expect(more.getAttribute('aria-expanded')).toBe('false'));
  });

  it('当前路由落在溢出入口上时「更多」标为当前页，菜单项同样标出', async () => {
    renderNav({ activeRoute: 'plugin:@fixture/b/agents' });
    const more = moreButton();

    expect(more?.getAttribute('aria-current')).toBe('page');
    fireEvent.click(more as HTMLElement);
    const current = (await screen.findAllByRole('menuitem')).filter(
      (node) => node.getAttribute('aria-current') === 'page',
    );
    expect(current.map((node) => node.getAttribute('data-nav-route'))).toEqual([
      'plugin:@fixture/b/agents',
    ]);
  });

  it('一级入口点击即回调；当前页落在一级入口上时「更多」不标当前', () => {
    const onSelect = renderNav({ activeRoute: 'plugin:@fixture/a/files' });
    const primary = document.querySelector('[data-nav="plugin:@fixture/a/files"]');

    expect(primary?.getAttribute('data-active')).toBe('true');
    expect(moreButton()?.hasAttribute('aria-current')).toBe(false);
    fireEvent.click(primary as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith('plugin:@fixture/a/files');
  });

  it('收起侧栏后入口仍可由无障碍名称识别', () => {
    renderNav({ collapsed: true });

    expect(screen.getByRole('button', { name: '文件' }).getAttribute('data-nav-route')).toBe(
      'plugin:@fixture/a/files',
    );
    expect(screen.getByRole('button', { name: '更多' }).getAttribute('data-nav-more')).toBe('true');
  });
});
