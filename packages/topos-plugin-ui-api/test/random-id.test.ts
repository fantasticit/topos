import { webcrypto } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { connectPluginSurface } from '@/client.js';
import { randomSurfaceId } from '@/random-id.js';

/** 非安全上下文：`crypto` 上只有 `getRandomValues`，没有 `randomUUID`。 */
function insecureCrypto(): void {
  vi.stubGlobal('crypto', { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe('界面侧随机标识', () => {
  it('没有 randomUUID 时照样生成 v4 格式且互不相同', () => {
    insecureCrypto();
    const ids = Array.from({ length: 64 }, () => randomSurfaceId());
    expect(ids.every((id) => V4.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('非安全上下文里，缺省浏览器环境的连接、调用与订阅都正常', async () => {
    insecureCrypto();
    const channel = new MessageChannel();
    const requests: { requestId: string; capability: string; input: unknown }[] = [];
    channel.port2.onmessage = (event) => {
      const request = event.data as { requestId: string; capability: string; input: unknown };
      requests.push(request);
      channel.port2.postMessage({
        kind: 'topos.surface.response',
        requestId: request.requestId,
        outcome: { ok: true, value: { accepted: true } },
      });
    };
    let listener: ((event: MessageEvent) => void) | undefined;
    const parent = {
      postMessage() {
        queueMicrotask(() =>
          listener?.({
            source: parent,
            data: { kind: 'topos.surface.connected', surfaceId: 'fixture', generation: 1 },
            ports: [channel.port1],
          } as unknown as MessageEvent),
        );
      },
    };
    vi.stubGlobal('window', {
      location: { href: 'http://127.0.0.1/plugin?nonce=n&generation=1' },
      parent,
      addEventListener: (type: string, next: (event: MessageEvent) => void) => {
        if (type === 'message') {
          listener = next;
        }
      },
      removeEventListener: () => undefined,
    });
    vi.stubGlobal(
      'MutationObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('document', {
      documentElement: { dataset: {}, style: { colorScheme: '' } },
      querySelector: () => null,
      createElement: () => ({}),
    });

    const client = await connectPluginSurface('fixture');
    await client.call('workspace.list');
    client.subscribe(
      'fixture.topic',
      () => undefined,
      () => undefined,
    );
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(requests.map((one) => one.capability)).toEqual(['workspace.list', 'topic.subscribe']);
    expect(requests.every((one) => V4.test(one.requestId))).toBe(true);
    expect(V4.test((requests[1]?.input as { subscriptionId: string }).subscriptionId)).toBe(true);
    client.close();
  });
});
