import { describe, expect, it } from 'vitest';
import { createSerialQueue } from '@/kernel/serial-queue.js';
import { deferred } from '@test/kernel/support/fake-driver.js';

describe('按键串行的队列', () => {
  it('同一个键的任务按提交顺序一个接一个跑，前一个没完后一个不开始', async () => {
    const queue = createSerialQueue();
    const first = deferred();
    const log: string[] = [];
    const a = queue.run('s', async () => {
      log.push('a:start');
      await first.promise;
      log.push('a:end');
    });
    const b = queue.run('s', async () => {
      log.push('b:start');
    });
    // 让出若干轮微任务：如果 b 不等 a，这时它已经开始了。
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
    expect(log).toEqual(['a:start']);
    first.release();
    await Promise.all([a, b]);
    expect(log).toEqual(['a:start', 'a:end', 'b:start']);
  });

  it('不同键互不阻塞', async () => {
    const queue = createSerialQueue();
    const stuck = deferred();
    const slow = queue.run('one', () => stuck.promise);
    await expect(queue.run('two', async () => 'done')).resolves.toBe('done');
    stuck.release();
    await slow;
  });

  it('前一个任务失败不连累后面的任务，失败只交给它自己的调用方', async () => {
    const queue = createSerialQueue();
    const failed = queue.run('s', async () => {
      throw new Error('boom');
    });
    const next = queue.run('s', async () => 'ok');
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});
