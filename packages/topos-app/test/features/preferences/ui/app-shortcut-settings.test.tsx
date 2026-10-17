import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/app-shortcuts.js';
import { AppShortcutSettings } from '@/features/preferences/ui/AppShortcutSettings.js';

afterEach(cleanup);

describe('应用快捷键设置面板', () => {
  it('允许直接清除已经绑定的快捷键', () => {
    const onChange = vi.fn();
    render(<AppShortcutSettings shortcuts={DEFAULT_APP_SHORTCUTS} onChange={onChange} />);

    fireEvent.click(document.querySelector('[aria-label="清除收起或展开侧边栏快捷键"]') as Element);

    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_APP_SHORTCUTS,
      toggleSidebar: 'none',
    });
  });

  it('点击录入框后可直接绑定新的组合键', () => {
    const onChange = vi.fn();
    render(<AppShortcutSettings shortcuts={DEFAULT_APP_SHORTCUTS} onChange={onChange} />);

    const recorder = document.querySelector('[data-shortcut-field="newTask"]') as Element;
    fireEvent.click(recorder);
    // 换成没有主人的那一档：`⌘K` 自命令面板起是「打开命令面板」的缺省绑定，
    // 拿它来录入会被冲突检测正确地挡下来（下面那条用例守的正是这件事）。
    fireEvent.keyDown(recorder, { code: 'KeyJ', key: 'j', ctrlKey: true });

    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_APP_SHORTCUTS,
      newTask: 'modifier|KeyJ',
    });
  });
});

it('搜索只显示匹配命令，清空后恢复完整列表', () => {
  render(<AppShortcutSettings shortcuts={DEFAULT_APP_SHORTCUTS} onChange={vi.fn()} />);
  fireEvent.change(document.querySelector('[aria-label="搜索快捷键"]') as Element, {
    target: { value: '全屏' },
  });
  expect(
    [...document.querySelectorAll('[data-shortcut-row]')].map((node) =>
      node.getAttribute('data-shortcut-row'),
    ),
  ).toEqual(['toggleFullscreen']);
  fireEvent.change(document.querySelector('[aria-label="搜索快捷键"]') as Element, {
    target: { value: '' },
  });
  expect(document.querySelectorAll('[data-shortcut-row]').length).toBeGreaterThan(10);
});

it('录入已经占用的组合键不会覆盖其他操作', () => {
  const onChange = vi.fn();
  render(<AppShortcutSettings shortcuts={DEFAULT_APP_SHORTCUTS} onChange={onChange} />);
  const recorder = document.querySelector('[data-shortcut-field="newTask"]') as Element;
  fireEvent.click(recorder);
  fireEvent.keyDown(recorder, { code: 'KeyF', key: 'f', ctrlKey: true });
  expect(onChange).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
});

it('全部恢复默认同时恢复应用绑定与发送方式', async () => {
  const onChange = vi.fn();
  const send = vi.fn();
  const { getByRole } = render(
    <AppShortcutSettings
      shortcuts={{ ...DEFAULT_APP_SHORTCUTS, newTask: 'none' }}
      onChange={onChange}
      composerSendShortcut="modifier-enter"
      onSaveComposerSendShortcut={send}
    />,
  );
  fireEvent.click(getByRole('button', { name: '全部恢复默认' }));
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('enter'));
  expect(onChange).toHaveBeenCalledWith(DEFAULT_APP_SHORTCUTS);
});

it('为停止生成录入带修饰键的 Escape 时按原样保存', () => {
  const onChange = vi.fn();
  render(<AppShortcutSettings shortcuts={DEFAULT_APP_SHORTCUTS} onChange={onChange} />);
  const recorder = document.querySelector('[data-shortcut-field="stopGeneration"]') as Element;
  fireEvent.click(recorder);
  fireEvent.keyDown(recorder, { code: 'Escape', key: 'Escape', ctrlKey: true });
  expect(onChange).toHaveBeenCalledWith({
    ...DEFAULT_APP_SHORTCUTS,
    stopGeneration: 'modifier|Escape',
  });
});

/**
 * 应用绑定那一半失败（原生窗口组合键注册不下来时它必然 reject）不该把发送方式的
 * 恢复一起拖掉——两者之间没有任何依赖。
 */
it('恢复默认时应用绑定保存失败仍恢复发送方式', async () => {
  const onChange = vi.fn().mockRejectedValue(new Error('窗口快捷键未能注册，请换一个组合键。'));
  const send = vi.fn();
  const { getByRole } = render(
    <AppShortcutSettings
      shortcuts={{ ...DEFAULT_APP_SHORTCUTS, toggleWindow: 'alt|shift|KeyQ' }}
      onChange={onChange}
      composerSendShortcut="modifier-enter"
      onSaveComposerSendShortcut={send}
    />,
  );
  fireEvent.click(getByRole('button', { name: '全部恢复默认' }));
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  expect(send).toHaveBeenCalledWith('enter');
});

it('恢复默认时发送方式保存失败也不挡住应用绑定', async () => {
  const onChange = vi.fn();
  const send = vi.fn(() => {
    throw new Error('发送方式未能保存，请稍后重试。');
  });
  const { getByRole } = render(
    <AppShortcutSettings
      shortcuts={{ ...DEFAULT_APP_SHORTCUTS, newTask: 'none' }}
      onChange={onChange}
      composerSendShortcut="modifier-enter"
      onSaveComposerSendShortcut={send}
    />,
  );
  fireEvent.click(getByRole('button', { name: '全部恢复默认' }));
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(DEFAULT_APP_SHORTCUTS));
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
});
