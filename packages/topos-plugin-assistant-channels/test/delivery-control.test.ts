import type { PluginControlContext } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { pendingDeliveryPrefix, deliveryControl } from '@/delivery-control.js';
import { pendingDeliveryKey } from '@/channel-runtime.js';

function contextWith(userId: string | undefined) {
  const memory = new Map<string, string>();
  const docs = {
    read: async (key: string) => memory.get(key) ?? null,
    write: async (key: string, value: string) => {
      memory.set(key, value);
    },
    delete: async (key: string) => {
      memory.delete(key);
    },
    list: async (prefix: string) => [...memory.keys()].filter((key) => key.startsWith(prefix)),
  };
  const context = { home: '/h', userId, runtime: { docs } } as unknown as PluginControlContext;
  return { context, memory, docs };
}

const request = {
  sessionId: 's1',
  workspaceId: 'w1',
  bindingId: 'b1',
  inputId: 'automation:s1',
};

describe('投递登记控制面', () => {
  it('登记写入投递运行时读取的同一个键，记录只含四个标识', async () => {
    const { context, memory, docs } = contextWith('u1');
    await deliveryControl.handle(context, 'delivery.register', request);
    const key = pendingDeliveryKey('u1', request.inputId);
    expect(JSON.parse(memory.get(key) ?? 'null')).toEqual(request);
    expect(await docs.list(pendingDeliveryPrefix('u1'))).toEqual([key]);
  });

  it('撤销删除登记所在的键', async () => {
    const { context, memory } = contextWith('u1');
    await deliveryControl.handle(context, 'delivery.register', request);
    await deliveryControl.handle(context, 'delivery.cancel', { inputId: request.inputId });
    expect(memory.size).toBe(0);
  });

  it('缺少标识或宿主存储时拒绝', async () => {
    const { context } = contextWith('u1');
    await expect(
      deliveryControl.handle(context, 'delivery.register', { ...request, bindingId: '' }),
    ).rejects.toThrow();
    await expect(
      deliveryControl.handle(contextWith(undefined).context, 'delivery.register', request),
    ).rejects.toThrow();
  });
});
