import { expect, it, vi } from 'vitest';
import { createEmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client.js';
it('驻留界面接收真实展示状态，关闭连接后不再保留监听', () => {
  const handle = createEmbeddedSurfaceClient({
    topics: { dispose: vi.fn() } as never,
    perform: vi.fn().mockResolvedValue({}),
  });
  handle.pushVisibility(false);
  const listener = vi.fn();
  const stop = handle.client.onVisibility!(listener);
  expect(listener).toHaveBeenLastCalledWith(false);
  handle.pushVisibility(true);
  expect(listener).toHaveBeenLastCalledWith(true);
  stop();
  handle.pushVisibility(false);
  expect(listener).toHaveBeenCalledTimes(2);
  const active = vi.fn();
  handle.client.onVisibility!(active);
  handle.client.close();
  expect(active).toHaveBeenLastCalledWith(false);
  handle.pushVisibility(true);
  expect(active).toHaveBeenCalledTimes(2);
});
