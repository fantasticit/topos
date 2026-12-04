import { describe, expect, it } from 'vitest';
import { createTargetClaims } from '@/kernel/target-claims.js';
import { deferred } from '@test/kernel/support/fake-driver.js';

describe('按目标标识认领新页面', () => {
  it('两次开页的页面倒序到达，各自拿到自己的那一个', async () => {
    const claims = createTargetClaims<string>(1_000);
    const first = claims.open(async () => 'A');
    const second = claims.open(async () => 'B');
    expect(await claims.arrived('B', 'page-B')).toBe(true);
    expect(await claims.arrived('A', 'page-A')).toBe(true);
    expect(await first).toBe('page-A');
    expect(await second).toBe('page-B');
  });

  it('页面事件先于开页应答到达时，仍判给发起开页的一方', async () => {
    const claims = createTargetClaims<string>(1_000);
    const answer = deferred();
    const opened = claims.open(async () => {
      await answer.promise;
      return 'A';
    });
    const arrival = claims.arrived('A', 'page-A');
    answer.release();
    expect(await arrival).toBe(true);
    expect(await opened).toBe('page-A');
  });

  it('没人认领的页面如实答未认领，也不会被之后的开页误领', async () => {
    const claims = createTargetClaims<string>(1_000);
    expect(await claims.arrived('X', 'page-X')).toBe(false);
    const opened = claims.open(async () => 'A');
    expect(await claims.arrived('Y', 'page-Y')).toBe(false);
    expect(await claims.arrived('A', 'page-A')).toBe(true);
    expect(await opened).toBe('page-A');
  });

  it('页面迟迟不来就超时失败，之后到达的同一目标不再被认领', async () => {
    const claims = createTargetClaims<string>(5);
    await expect(claims.open(async () => 'A')).rejects.toThrow();
    expect(await claims.arrived('A', 'page-A')).toBe(false);
  });

  it('开页请求本身失败时原样失败', async () => {
    const claims = createTargetClaims<string>(1_000);
    await expect(
      claims.open(async () => {
        throw new Error('create failed');
      }),
    ).rejects.toThrow('create failed');
    expect(await claims.arrived('A', 'page-A')).toBe(false);
  });
});
