import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AppSettings } from '@/AppSettings.js';
import { appUiExtensions } from '@/ui-extensions.js';

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('fixture');
});

it('设置贡献具有独立导航入口，仅在选中时挂载，关闭即释放', () => {
  const dispose = vi.fn();
  const mount = vi.fn(() => dispose);
  appUiExtensions.register('fixture', 'settings.section', {
    id: 'fixture:preferences',
    label: '选项',
    description: '配置项',
    mount,
  });
  const view = render(<AppSettings scheme="light" dispatch={() => undefined} />);
  expect(mount).not.toHaveBeenCalled();
  const tab = view.baseElement.querySelector('[data-settings-pane="fixture:preferences"]');
  expect(tab).not.toBeNull();
  if (tab === null) {
    throw new Error('缺少插件设置导航');
  }
  fireEvent.click(tab);
  expect(mount).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(dispose).toHaveBeenCalledTimes(1);
});
