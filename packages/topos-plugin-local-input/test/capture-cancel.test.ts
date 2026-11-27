import { expect, it, vi } from 'vitest';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { createLocalInputControl } from '@/control.js';
it('调用方持有捕获标识，在原生端口返回前即可取消且不会保留迟到图片', async () => {
  let complete!: (value: {
    bytes: Uint8Array;
    mediaType: string;
    width: number;
    height: number;
  }) => void;
  const capture = vi.fn(
    () =>
      new Promise<{ bytes: Uint8Array; mediaType: string; width: number; height: number }>(
        (resolve) => {
          complete = resolve;
        },
      ),
  );
  const runtime = createLocalInputControl({ capture, insert: vi.fn() });
  const context = { home: '/tmp', userId: 'u', workspaceId: 'w' } as PluginControlContext;
  const pending = runtime.control.handle(context, 'local-input.capture.start', {
    id: 'capture-request',
  });
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
  expect(
    await runtime.control.handle(context, 'local-input.capture.cancel', { id: 'capture-request' }),
  ).toMatchObject({ state: 'cancelled' });
  complete({ bytes: new Uint8Array([1]), mediaType: 'image/png', width: 1, height: 1 });
  expect(await pending).toEqual({ id: 'capture-request', state: 'cancelled' });
  await expect(
    runtime.control.handle(context, 'local-input.capture.read', { id: 'capture-request' }),
  ).rejects.toThrow();
});
