import { expect, it } from 'vitest';

import { connectPluginSurface, type PluginSurfaceEnvironment } from '@/client.js';

it('界面能收到宿主外观变化通知，并在关闭后停止投递', async () => {
  const channel = new MessageChannel();
  channel.port2.start();
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage() {
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: { kind: 'topos.surface.connected', surfaceId: 'sample-surface', generation: 1 },
          ports: [channel.port1],
        } as unknown as MessageEvent),
      );
    },
  };
  const environment: PluginSurfaceEnvironment = {
    href: 'http://127.0.0.1/plugin?nonce=nonce-1&generation=1',
    parent,
    addMessageListener(next) {
      listener = next;
    },
    removeMessageListener() {
      listener = undefined;
    },
    randomId: () => 'id',
  };
  const client = await connectPluginSurface('sample-surface', environment);
  let delivered = 0;
  const stop = client.onAppearance(() => {
    delivered += 1;
  });
  channel.port2.postMessage({ kind: 'topos.surface.appearance' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(delivered).toBe(1);
  stop();
  channel.port2.postMessage({ kind: 'topos.surface.appearance' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(delivered).toBe(1);
  client.close();
});
