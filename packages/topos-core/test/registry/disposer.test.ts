import { describe, expect, it, vi } from 'vitest';

import { combineDisposers, createDisposer } from '@/registry/disposer';

describe('registry/disposer 幂等撤销', () => {
  it('副作用只执行一次，重复撤销不再触发', () => {
    const effect = vi.fn();
    const dispose = createDisposer(effect);

    dispose();
    dispose();
    dispose();

    expect(effect).toHaveBeenCalledTimes(1);
  });

  it('撤销前后 disposed 反映真实状态', () => {
    const dispose = createDisposer(() => undefined);

    expect(dispose.disposed).toBe(false);
    dispose();
    expect(dispose.disposed).toBe(true);
  });

  it('副作用抛错后仍视为已撤销，第二次调用不重复抛', () => {
    const effect = vi.fn(() => {
      throw new Error('清理失败');
    });
    const dispose = createDisposer(effect);

    expect(() => dispose()).toThrow('清理失败');
    expect(dispose()).toBeUndefined();
    expect([effect.mock.calls.length, dispose.disposed]).toEqual([1, true]);
  });
});

describe('registry/disposer 组合撤销', () => {
  it('合并后的句柄按注册的逆序撤销全部成员', () => {
    const order: string[] = [];
    const combined = combineDisposers(
      createDisposer(() => order.push('第一个')),
      createDisposer(() => order.push('第二个')),
    );

    combined();

    expect(order).toEqual(['第二个', '第一个']);
  });

  it('某个成员抛错不阻止其余成员被撤销，错误照旧抛出', () => {
    const survivor = vi.fn();
    const combined = combineDisposers(
      createDisposer(survivor),
      createDisposer(() => {
        throw new Error('成员清理失败');
      }),
    );

    expect(() => combined()).toThrow('成员清理失败');
    expect(survivor).toHaveBeenCalledTimes(1);
  });

  it('合并句柄自身同样幂等', () => {
    const member = vi.fn();
    const combined = combineDisposers(createDisposer(member));

    combined();
    combined();

    expect([member.mock.calls.length, combined.disposed]).toEqual([1, true]);
  });
});
