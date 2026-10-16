import { describe, expect, it } from 'vitest';

import { boundedPool, settleAll } from '@/bounded-concurrency.js';

function deferred(): { promise: Promise<void>; resolve(): void; reject(error: Error): void } {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('boundedPool', () => {
  it('同时在途的任务数不超过上限，且全部执行', async () => {
    const pool = boundedPool(3);
    const gates = Array.from({ length: 10 }, () => deferred());
    let active = 0;
    let peak = 0;
    let done = 0;
    const runs = gates.map((gate) =>
      pool.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await gate.promise;
        active -= 1;
        done += 1;
      }),
    );
    for (const gate of gates) {
      gate.resolve();
      // eslint-disable-next-line no-await-in-loop -- 逐个放行，让排队任务依次入场。
      await Promise.resolve();
    }
    await Promise.all(runs);

    expect(done).toBe(10);
    expect(peak).toBe(3);
  });
});

describe('settleAll', () => {
  it('有任务失败时等其余全部落定后才拒绝，并抛出第一个错误', async () => {
    const slow = deferred();
    const failing = deferred();
    let outcome = 'pending';
    const settled = settleAll([failing.promise, slow.promise]).then(
      () => {
        outcome = 'resolved';
      },
      (error: unknown) => {
        outcome = (error as Error).message;
      },
    );
    failing.reject(new Error('first'));
    await new Promise((resolve) => setImmediate(resolve));
    expect(outcome).toBe('pending');

    slow.reject(new Error('second'));
    await settled;
    expect(outcome).toBe('first');
  });
});
