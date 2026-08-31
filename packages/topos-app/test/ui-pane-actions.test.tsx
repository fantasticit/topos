import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorsPane } from '@/AppPanes.js';
import { appUiExtensions } from '@/ui-extensions.js';

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('pane-action-fixture');
});
it('插件可向指定页签工具位贡献动作，离开目标页签就释放', async () => {
  const dispose = vi.fn();
  appUiExtensions.register('pane-action-fixture', 'panes.action', {
    id: 'pane-action-fixture:main',
    target: 'plugins',
    mount(container) {
      container.dataset.testAction = 'true';
      return { update: () => undefined, dispose };
    },
  });
  const user = userEvent.setup();
  render(<ConnectorsPane defaultTab="plugins" />);
  await waitFor(() =>
    expect(document.querySelector('[data-catalog-tools] [data-test-action]')).not.toBeNull(),
  );
  await user.click(document.querySelector('[data-tab="@topos/plugin-skill:skills"]')!);
  await waitFor(() => expect(dispose).toHaveBeenCalledOnce());
  expect(document.querySelector('[data-test-action]')).toBeNull();
});
