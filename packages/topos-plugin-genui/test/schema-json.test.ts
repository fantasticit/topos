import { describe, expect, it, vi } from 'vitest';
import { cloneBoundedJson } from '@/schema-json';

describe('纯 JSON 边界', () => {
  it('不触发 getter 或 toJSON，拒绝数组透传的额外属性', () => {
    const getter = vi.fn(() => '内容');
    const accessor = Object.defineProperty({}, 'items', { get: getter });
    expect(() => cloneBoundedJson(accessor)).toThrow();
    expect(getter).toHaveBeenCalledTimes(0);
    const serializer = vi.fn(() => ({ items: [] }));
    expect(() => cloneBoundedJson({ toJSON: serializer })).toThrow();
    expect(serializer).toHaveBeenCalledTimes(0);
    const array = Object.assign([], { onClick: '执行' });
    expect(() => cloneBoundedJson(array)).toThrow();
  });
  it('拒绝循环、稀疏数组、符号键及非 JSON 实例', () => {
    const cycle: unknown[] = [];
    cycle.push(cycle);
    for (const value of [
      cycle,
      new Array(3),
      new Date(),
      { [Symbol('key')]: true },
      { value: Infinity },
      undefined,
      1n,
    ]) {
      expect(() => cloneBoundedJson(value)).toThrow();
    }
    expect(cloneBoundedJson({ input: [null, true, 123, 'abc'] })).toEqual({
      input: [null, true, 123, 'abc'],
    });
  });
});
