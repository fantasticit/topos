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
    const current = { seq: 4, refs: new Set(['e1', 'f2e3']), withheld: new Set<string>() };
    expect(resolveRef(current, encodeRef(4, 'f2e3'))).toBe('f2e3');
    expect(codeOf(() => resolveRef(current, '3.e1'))).toBe('BROWSER_REF_STALE');
    expect(codeOf(() => resolveRef(current, '40.e1'))).toBe('BROWSER_REF_STALE');
    expect(codeOf(() => resolveRef(undefined, '4.e1'))).toBe('BROWSER_REF_STALE');
  });

  it('写法不对或本次快照里没有的编号报无效，不去猜', () => {
    const current = { seq: 4, refs: new Set(['e1']), withheld: new Set<string>() };
    expect(codeOf(() => resolveRef(current, 'e1'))).toBe('BROWSER_REF_INVALID');
    expect(codeOf(() => resolveRef(current, '4.'))).toBe('BROWSER_REF_INVALID');
    expect(codeOf(() => resolveRef(current, 'x.e1'))).toBe('BROWSER_REF_INVALID');
    expect(codeOf(() => resolveRef(current, '4.e9'))).toBe('BROWSER_REF_INVALID');
  });

  it('落在未获准站点的内嵌框架里的编号单独报出来；换了代次仍按过期报', () => {
    const current = { seq: 4, refs: new Set(['e1']), withheld: new Set(['f1e2']) };
    expect(codeOf(() => resolveRef(current, '4.f1e2'))).toBe('BROWSER_FRAME_BLOCKED');
    expect(codeOf(() => resolveRef(current, '3.f1e2'))).toBe('BROWSER_REF_STALE');
    expect(resolveRef(current, '4.e1')).toBe('e1');
  });
});
