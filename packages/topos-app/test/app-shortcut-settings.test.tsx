import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppShortcutSettings } from '@/AppShortcutSettings.js';
import { DEFAULT_APP_SHORTCUTS } from '@/app-shortcuts.js';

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
    fireEvent.keyDown(recorder, { code: 'KeyK', key: 'k', ctrlKey: true });

    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_APP_SHORTCUTS,
      newTask: 'modifier|KeyK',
    });
  });
});
