import { describe, expect, it, vi } from 'vitest';

import { settleCleanup } from '@/composition/cleanup.js';

describe('组合根清理聚合', () => {
  it('逐项执行全部清理，并把原始失败保留为首项与 cause', async () => {
    const primary = new Error('RUN_FAILED');
    const firstCleanup = new Error('ATTACHMENT_CLOSE_FAILED');
    const secondCleanup = new Error('DATA_RUN_CLOSE_FAILED');
    const last = vi.fn();

    const failure = await settleCleanup(
      [
        () => {
          throw firstCleanup;
        },
        async () => {
          throw secondCleanup;
        },
        last,
      ],
      { primary, message: '运行与清理均失败。' },
    ).catch((error: unknown) => error);

    expect(last).toHaveBeenCalledOnce();
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([primary, firstCleanup, secondCleanup]);
    expect((failure as Error & { cause?: unknown }).cause).toBe(primary);
  });

  it('没有清理失败时原样抛出原始失败', async () => {
    const primary = new Error('RUN_FAILED');

    await expect(settleCleanup([() => undefined], { primary, message: '运行失败。' })).rejects.toBe(
      primary,
    );
  });

  it('没有原始失败时聚合全部清理失败', async () => {
    const first = new Error('FIRST_CLOSE_FAILED');
    const second = new Error('SECOND_CLOSE_FAILED');

    const failure = await settleCleanup(
      [() => Promise.reject(first), () => Promise.reject(second)],
      { message: '清理失败。' },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([first, second]);
    expect((failure as Error & { cause?: unknown }).cause).toBe(first);
  });
});
