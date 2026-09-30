import { describe, expect, it } from 'vitest';

import { connectPluginSurface, type PluginSurfaceEnvironment } from '@/client.js';

function environmentOf(channel: MessageChannel): {
  readonly environment: PluginSurfaceEnvironment;
  readonly posted: unknown[];
} {
  const posted: unknown[] = [];
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage(message: unknown) {
      posted.push(message);
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: {
            kind: 'topos.surface.connected',
            surfaceId: 'fixture-route',
            generation: 3,
          },
          ports: [channel.port1],
        } as unknown as MessageEvent),
      );
    },
  };
  return {
    posted,
    environment: {
      href: 'http://127.0.0.1/plugin?nonce=nonce-1&generation=3',
      parent,
      addMessageListener(next) {
        listener = next;
      },
      removeMessageListener(next) {
        if (listener === next) {
          listener = undefined;
        }
      },
      randomId: () => 'request-1',
    },
  };
}

describe('surface client', () => {
  it('从短期 URL 取身份握手，并只经独占 MessagePort 调用 control', async () => {
    const channel = new MessageChannel();
    const { environment, posted } = environmentOf(channel);
    const requests: unknown[] = [];
    channel.port2.onmessage = (event) => {
      requests.push(event.data);
      const request = event.data as { requestId: string };
      channel.port2.postMessage({
        kind: 'topos.surface.response',
        requestId: request.requestId,
        outcome: { ok: true, value: { found: true } },
      });
    };
    const client = await connectPluginSurface('fixture-route', environment);
    expect(posted).toEqual([
      {
        kind: 'topos.surface.connect',
        protocol: { major: 1, minor: 0 },
        nonce: 'nonce-1',
        surfaceId: 'fixture-route',
        generation: 3,
      },
    ]);
    await expect(client.callControl('fixture.read', { value: 1 })).resolves.toEqual({
      found: true,
    });
    expect(requests).toEqual([
      {
        kind: 'topos.surface.request',
        requestId: 'request-1',
        capability: 'control.call',
        input: { method: 'fixture.read', params: { value: 1 } },
      },
    ]);
    client.close();
    channel.port2.close();
  });

  it('缺少连接身份时在发送握手前拒绝', async () => {
    const channel = new MessageChannel();
    const { environment, posted } = environmentOf(channel);
    expect(() =>
      connectPluginSurface('fixture-route', {
        ...environment,
        href: 'http://127.0.0.1/plugin',
      }),
    ).toThrow('连接身份');
    expect(posted).toEqual([]);
    channel.port1.close();
    channel.port2.close();
  });
});
