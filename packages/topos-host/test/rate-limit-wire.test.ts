/**
 * **RPM 限流要真的接到运行上，而且并发的派生运行必须共用同一份额度。**
 *
 * 用户实测撞到的原文：
 *
 * ```json
 * {"type":"RPM","message":"Too many requests, the rate limit is 15 times per minute.",
 *  "quota":15,"used":31}
 * ```
 *
 * 端点每分钟只收 15 次，而一次派四个派生运行就是四条并发请求 + 团长自己。core 那侧已经
 * 有了闸（`@topos/core/rate-limit`），但它是**一个实例**——宿主不造那个实例、不把它
 * 交给 `createAgent`，闸就永远不在链上。
 *
 * **最要命的一条是「同一个实例」**：派生运行与成员各有自己的 `ModelClient`（`createAgent`
 * 里每次都 `createModelClient`），但它们的 `AgentConfig` 是从父配置展开来的。所以只要
 * 交下去的是同一个实例，额度就顺着那条既有的展开链共用；而若按档案里那个数字在每个
 * 装配处现造一个，四个派生运行就是 4 × 15/min——**限了等于没限，且症状与不限一模一样**。
 */
import { rateLimiterFor, resetRateLimiters } from '@/rate-limit-registry.js';

import { afterEach, describe, expect, it } from 'vitest';

const PROFILE = {
  id: 'p1',
  displayName: '档案一',
  baseUrl: 'https://127.0.0.1:1/v1',
  model: 'm1',
  fillUsage: [],
} as const;

afterEach(() => {
  resetRateLimiters();
});

describe('限流器的实例', () => {
  it('没配额度就不造闸——不配即维持今天的行为（撞了走重试）', () => {
    expect(rateLimiterFor(PROFILE, 'sk-1')).toBeUndefined();
  });

  /**
   * **同一个端点 + 同一把凭证，必须是同一个实例。** 这条是整件事的要害：拿到两个
   * 实例的四个派生运行，各自都以为自己只发了 15 次。
   */
  it('同端点同凭证拿到同一个实例', () => {
    const profile = { ...PROFILE, rpmLimit: 15 };
    const first = rateLimiterFor(profile, 'sk-1');
    const second = rateLimiterFor(profile, 'sk-1');

    expect(first).toBeDefined();
    expect(second).toBe(first);
  });

  /**
   * 换了端点或换了凭证就是另一份额度——那是**另一个账户在另一处**的配额，
   * 共用一个闸只会让两边互相拖慢，而端点那侧根本不这么算。
   */
  it('换端点或换凭证是另一份额度', () => {
    const profile = { ...PROFILE, rpmLimit: 15 };
    const base = rateLimiterFor(profile, 'sk-1');

    expect(rateLimiterFor({ ...profile, baseUrl: 'https://127.0.0.1:2/v1' }, 'sk-1')).not.toBe(
      base,
    );
    expect(rateLimiterFor(profile, 'sk-2')).not.toBe(base);
  });

  /** 改了额度就得换一个闸——旧实例的窗口按旧额度算，留着它等于改了个寂寞。 */
  it('额度改了就换一个闸', () => {
    const base = rateLimiterFor({ ...PROFILE, rpmLimit: 15 }, 'sk-1');

    expect(rateLimiterFor({ ...PROFILE, rpmLimit: 30 }, 'sk-1')).not.toBe(base);
  });
});
