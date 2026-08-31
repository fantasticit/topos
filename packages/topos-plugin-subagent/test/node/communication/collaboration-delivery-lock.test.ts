import { describe, expect, it } from 'vitest';

import { serializeCollaborationDelivery } from '@/node/communication/collaboration-delivery-lock.js';

describe('协作消息同标识串行化', () => {
  it('前一次执行失败后释放队列，同一标识仍可重试', async () => {
    await expect(
      serializeCollaborationDelivery('session\0message', async () => {
        throw new Error('首次失败');
      }),
    ).rejects.toThrow('首次失败');

    await expect(
      serializeCollaborationDelivery('session\0message', async () => '重试完成'),
    ).resolves.toBe('重试完成');
  });

  it('重叠执行严格保持入队顺序', async () => {
    const order: string[] = [];
    let releaseFirst = (): void => undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = serializeCollaborationDelivery('session\0message', async () => {
      order.push('first:start');
      await firstGate;
      order.push('first:end');
    });
    const second = serializeCollaborationDelivery('session\0message', async () => {
      order.push('second');
    });
    const third = serializeCollaborationDelivery('session\0message', async () => {
      order.push('third');
    });

    await Promise.resolve();
    expect(order).toEqual(['first:start']);
    releaseFirst();
    await Promise.all([first, second, third]);
    expect(order).toEqual(['first:start', 'first:end', 'second', 'third']);
  });
});
