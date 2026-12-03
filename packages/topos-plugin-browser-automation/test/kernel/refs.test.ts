import { describe, expect, it } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { createRefClock, encodeRef, resolveRef } from '@/kernel/refs.js';

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : String(error);
  }
  return 'no-error';
};

describe('编号解析', () => {
  it('序号全局单调递增', () => {
    const clock = createRefClock();
    expect([clock.next(), clock.next(), clock.next()]).toEqual([1, 2, 3]);
  });

  it('当前代次内的编号还原成原始编号；别的代次、没有代次一律报过期', () => {
    const current = { seq: 4, refs: new Set(['e1', 'f2e3']) };
    expect(resolveRef(current, encodeRef(4, 'f2e3'))).toBe('f2e3');
    expect(codeOf(() => resolveRef(current, '3.e1'))).toBe('BROWSER_REF_STALE');
    expect(codeOf(() => resolveRef(current, '40.e1'))).toBe('BROWSER_REF_STALE');
    expect(codeOf(() => resolveRef(undefined, '4.e1'))).toBe('BROWSER_REF_STALE');
  });

  it('写法不对或本次快照里没有的编号报无效，不去猜', () => {
    const current = { seq: 4, refs: new Set(['e1']) };
    expect(codeOf(() => resolveRef(current, 'e1'))).toBe('BROWSER_REF_INVALID');
    expect(codeOf(() => resolveRef(current, '4.'))).toBe('BROWSER_REF_INVALID');
    expect(codeOf(() => resolveRef(current, 'x.e1'))).toBe('BROWSER_REF_INVALID');
    expect(codeOf(() => resolveRef(current, '4.e9'))).toBe('BROWSER_REF_INVALID');
  });
});
