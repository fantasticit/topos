import { expect, it, vi } from 'vitest';
import { configureStatusWindow } from '@/platform/desktop/status-window.js';

it('窗口开关按请求顺序交接，迟到的开启不能覆盖后来的关闭', async () => {
  let release: (() => void) | undefined;
  const invoke = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValue(undefined);
  const globals = { __TAURI_INTERNALS__: { invoke } };
  const opening = configureStatusWindow(globals, {
    enabled: true,
    position: 'top',
    display: 'main',
  });
  await Promise.resolve();
  const closing = configureStatusWindow(globals, {
    enabled: false,
    position: 'top',
    display: 'main',
  });
  await Promise.resolve();
  expect(invoke).toHaveBeenCalledTimes(1);
  release?.();
  await Promise.all([opening, closing]);
  expect(invoke.mock.calls.map((args) => args[1]?.enabled)).toEqual([true, false]);
});
