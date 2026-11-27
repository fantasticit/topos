import { windowEdits } from '@/shared/ui/window-edit-state.js';
import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import {
  defineSettingsPages,
  type SettingsPageContext,
} from '@/app/composition/settings-registry.js';
import { settingsNavOf, settledSettingsPane } from '@/app/composition/settings-nav.js';

function DraftPage(props: SettingsPageContext) {
  const [value, setValue] = useState('');
  return (
    <input
      data-draft
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
        props.setDirty(event.target.value.length > 0);
      }}
    />
  );
}
const pages = defineSettingsPages([
  {
    id: 'draft',
    title: '草稿',
    description: '',
    group: 'preferences',
    keywords: ['定位'],
    component: DraftPage,
  },
]);

describe('设置模块注册与保留', () => {
  it('打开设置时焦点进入搜索输入，不抢占返回操作', () => {
    const view = render(
      <SettingsShell
        open
        tab="draft"
        nav={settingsNavOf(['shortcuts'], [], pages)}
        pages={pages}
        onClose={() => undefined}
        onPick={() => undefined}
        retained={null}
        renderPage={() => <div />}
      />,
    );
    expect(document.activeElement).toBe(view.getByRole('searchbox', { name: '搜索设置' }));
    view.unmount();
  });

  it('拒绝重复注册，只保留实际提供的页面声明', () => {
    expect(() => defineSettingsPages(pages, pages)).toThrow();
    const replacements = defineSettingsPages([{ ...pages[0]!, id: 'usage' }]);
    expect(replacements).toHaveLength(1);
    expect(replacements.filter((page) => page.id === 'usage')).toHaveLength(1);
    expect(replacements.find((page) => page.id === 'usage')?.component).toBe(DraftPage);
  });
  it('移除页面回退到同组首个可用页面', () => {
    const before = settingsNavOf(['shortcuts'], [], pages);
    const after = settingsNavOf(['shortcuts']);
    expect(settledSettingsPane('draft', before, after).pane).toBe('shortcuts');
  });
  it('脏草稿阻止直接离开，取消确认后输入仍在；返回恢复滚动', async () => {
    const onClose = vi.fn();
    const onPick = vi.fn();
    const nav = settingsNavOf(['shortcuts'], [], pages);
    const props = {
      open: true,
      tab: 'draft',
      nav,
      pages,
      onClose,
      onPick,
      retained: null,
      renderPage: () => <div />,
    };
    const view = render(<SettingsShell {...props} />);
    expect(document.activeElement).toBe(view.container.querySelector('input[type="search"]'));
    const input = await waitFor(() =>
      view.container.querySelector<HTMLInputElement>('[data-draft]')!,
    );
    fireEvent.change(input, { target: { value: '保留的输入' } });
    expect(windowEdits.read().dirty).toBe(true);
    const scroll = view.container.querySelector<HTMLElement>('[data-settings-scroll]')!;
    scroll.scrollTop = 180;
    fireEvent.scroll(scroll);
    fireEvent.click(view.container.querySelector('[data-settings-pane="shortcuts"]')!);
    expect(onPick).not.toHaveBeenCalled();
    const dialog = await waitFor(() => document.querySelector('[role="dialog"]')!);
    fireEvent.keyDown(dialog, { key: 'Escape', keyCode: 27 });
    expect(input.value).toBe('保留的输入');
    view.rerender(<SettingsShell {...props} tab="shortcuts" />);
    view.rerender(<SettingsShell {...props} />);
    await act(async () => undefined);
    expect(scroll.scrollTop).toBe(180);
    expect(view.container.querySelector<HTMLInputElement>('[data-draft]')?.value).toBe(
      '保留的输入',
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(windowEdits.read().dirty).toBe(true);
    fireEvent.change(view.container.querySelector('[data-draft]')!, { target: { value: '' } });
    expect(windowEdits.read().dirty).toBe(false);
  });
});

it('打开设置先聚焦搜索，退出时恢复原入口焦点', async () => {
  cleanup();
  const trigger = document.createElement('button');
  document.body.append(trigger);
  trigger.focus();
  const close = vi.fn();
  const props = {
    open: true,
    tab: 'draft',
    nav: settingsNavOf([], [], pages),
    pages,
    retained: null,
    renderPage: () => null,
    onPick: vi.fn(),
    onClose: close,
  };
  const view = render(<SettingsShell {...props} />);
  try {
    const search = view.container.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    view.rerender(<SettingsShell {...props} open={false} />);
    expect(document.activeElement).toBe(trigger);
  } finally {
    view.unmount();
    trigger.remove();
  }
});

it('只读设置内容仍优先聚焦搜索，不聚焦返回按钮', async () => {
  cleanup();
  const view = render(
    <SettingsShell
      open
      tab="user"
      nav={settingsNavOf(['user'])}
      pages={[]}
      onClose={vi.fn()}
      onPick={vi.fn()}
      retained={null}
      renderPage={() => <p>本机状态</p>}
    />,
  );
  try {
    const search = view.container.querySelector('input[type="search"]');
    await waitFor(() => expect(document.activeElement).toBe(search));
  } finally {
    view.unmount();
  }
});
