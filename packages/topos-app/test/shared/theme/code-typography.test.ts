import { afterEach, expect, it, vi } from 'vitest';

import { observeCodeTypography } from '@topos/ui/shared/theme/code-typography.js';

afterEach(() => document.documentElement.removeAttribute('style'));

it('代码字号独立更新并在释放编辑器时停止订阅', async () => {
  const root = document.documentElement;
  root.style.setProperty('--code-size', '13px');
  root.style.setProperty('--font-mono', 'monospace');
  const updateOptions = vi.fn();
  const stop = observeCodeTypography({ updateOptions });
  expect(updateOptions).toHaveBeenLastCalledWith({ fontSize: 13, fontFamily: 'monospace' });
  root.style.setProperty('--code-size', '16px');
  await vi.waitFor(() =>
    expect(updateOptions).toHaveBeenLastCalledWith({ fontSize: 16, fontFamily: 'monospace' }),
  );
  root.style.setProperty('--type-size', '22px');
  await Promise.resolve();
  expect(updateOptions).toHaveBeenLastCalledWith({ fontSize: 16, fontFamily: 'monospace' });
  stop();
  updateOptions.mockClear();
  root.style.setProperty('--code-size', '11px');
  await Promise.resolve();
  expect(updateOptions).not.toHaveBeenCalled();
});
