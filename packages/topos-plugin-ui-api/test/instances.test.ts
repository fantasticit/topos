/**
 * `transcript-card` 槽界面收实时卡实例（design §23.22）：App 推整组快照，界面拿到的永远是最新那一组；
 * 推送先于监听到达也不丢；形状不对的推送不投递。
 */
import { describe, expect, it, vi } from 'vitest';

import { connectPluginSurface, type PluginSurfaceEnvironment } from '@/client.js';

function environmentOf(channel: MessageChannel, minor?: number): PluginSurfaceEnvironment {
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage() {
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: {
            kind: 'topos.surface.connected',
            surfaceId: 'cards',
            generation: 1,
            ...(minor === undefined ? {} : { protocol: { major: 1, minor } }),
          },
          ports: [channel.port1],
        } as unknown as MessageEvent),
      );
    },
  };
  return {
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
}

describe('实时卡实例推送', () => {
  it.each([
    [4, false],
    [5, true],
  ])('按 App 协议次版本 %i 判断位置报告能力', async (minor, supported) => {
    const client = await connectPluginSurface('cards', environmentOf(new MessageChannel(), minor));
    expect(client.supportsRevealOffsets).toBe(supported);
    client.close();
  });
  it('先到的那一组留给后来的监听；之后每一组整组替换', async () => {
    const channel = new MessageChannel();
    channel.port2.start();
    const client = await connectPluginSurface('cards', environmentOf(channel));
    channel.port2.postMessage({
      kind: 'topos.surface.instances',
      instances: [{ key: 'a', payload: { n: 1 } }],
    });
    const first: unknown[] = [];
    const stopFirst = client.onInstances((instances) => first.push(instances));
    await vi.waitFor(() => expect(first).toEqual([[{ key: 'a', payload: { n: 1 } }]]));
    stopFirst();
    const seen: unknown[] = [];
    const stop = client.onInstances((instances) => seen.push(instances));
    expect(seen).toEqual([[{ key: 'a', payload: { n: 1 } }]]);
    channel.port2.postMessage({
      kind: 'topos.surface.instances',
      instances: [
        { key: 'a', payload: { n: 2 } },
        { key: 'b', payload: null },
      ],
    });
    await vi.waitFor(() =>
      expect(seen.at(-1)).toEqual([
        { key: 'a', payload: { n: 2 } },
        { key: 'b', payload: null },
      ]),
    );

    stop();
    channel.port2.postMessage({ kind: 'topos.surface.instances', instances: [] });
    const after: unknown[] = [];
    const stopAfter = client.onInstances((instances) => after.push(instances));
    await vi.waitFor(() => expect(after.at(-1)).toEqual([]));
    expect(seen).toHaveLength(2);
    stopAfter();
    client.close();
  });

  it('形状不对的推送不投递', async () => {
    const channel = new MessageChannel();
    channel.port2.start();
    const client = await connectPluginSurface('cards', environmentOf(channel));
    const seen: unknown[] = [];
    client.onInstances((instances) => seen.push(instances));
    for (const bad of [
      { kind: 'topos.surface.instances', instances: 'x' },
      { kind: 'topos.surface.instances', instances: [{ payload: 1 }] },
      { kind: 'topos.surface.instances', instances: [{ key: '', payload: 1 }] },
    ]) {
      channel.port2.postMessage(bad);
    }
    channel.port2.postMessage({ kind: 'topos.surface.instances', instances: [] });
    await vi.waitFor(() => expect(seen).toEqual([[]]));
    client.close();
  });
});
