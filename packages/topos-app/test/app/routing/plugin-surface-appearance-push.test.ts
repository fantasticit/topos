import { expect, it, vi } from 'vitest';

import { pushSurfaceAppearance } from '@/app/routing/plugin-surface-appearance-push.js';

it('仅控件风格或动效改变也推送新序号，切回后显式发送默认值', async () => {
  const root = document.createElement('div');
  const postMessage = vi.fn();
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  root.dataset.controlStyle = 'illustrated';
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({
    controlStyle: 'illustrated',
    motion: 'system',
    revision: 2,
  });
  root.dataset.motion = 'reduce';
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(3));
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({
    controlStyle: 'illustrated',
    motion: 'reduce',
    revision: 3,
  });
  delete root.dataset.controlStyle;
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(4));
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({ controlStyle: 'default', revision: 4 });
  stop();
  root.dataset.motion = 'system';
  await Promise.resolve();
  expect(postMessage).toHaveBeenCalledTimes(4);
});
