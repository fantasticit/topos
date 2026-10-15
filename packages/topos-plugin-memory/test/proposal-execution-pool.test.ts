import { describe, expect, it } from 'vitest';

import { createMemoryProposalExecutionPool } from '@/proposal-execution-pool.js';

describe('Memory proposal execution pool lifecycle', () => {
  it('close 会终止现有执行并永久拒绝后续 start', () => {
    const pool = createMemoryProposalExecutionPool();
    const item = { id: 'work-1' } as never;
    const running = pool.start(item)!;

    pool.close(new Error('generation closed'));

    expect(running.signal.aborted).toBe(true);
    expect(pool.start({ id: 'work-2' } as never)).toBeUndefined();
    expect(() => pool.assertOpen()).toThrow('generation closed');
  });
});
