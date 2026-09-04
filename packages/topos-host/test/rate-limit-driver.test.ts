/**
 * **限流器要出现在装配出来的 `AgentConfig` 上。**
 *
 * 注册表本身有另一份用例守着（`rate-limit-wire.test.ts` 管「谁和谁共用同一份额度」）。
 * 这一份守的是它后面那一步——**运行的装配处真的把它挂上去**。
 *
 * 分两份而不是一份：拆开之后，「造对了闸但没挂上」与「挂上了但各限各的」是两条不同的
 * 红。合成一条的话，前者的红会被后者的绿盖住，而它俩的线上症状一模一样（照样撞 429）。
 */
import { rateLimitConfigOf } from '@/run-driver.js';
import { resetRateLimiters } from '@/rate-limit-registry.js';

import { afterEach, describe, expect, it } from 'vitest';

const PLAIN = {
  id: 'p1',
  displayName: '档案一',
  baseUrl: 'https://127.0.0.1:1/v1',
  model: 'm1',
  fillUsage: [],
} as const;

afterEach(() => {
  resetRateLimiters();
});

describe('装配处挂限流器', () => {
  it('没填额度就整块不装——不是装一个空的', () => {
    const config = rateLimitConfigOf(PLAIN, 'sk-1');

    expect(config).toEqual({});
    // 装一个 `rateLimiter: undefined` 与不装，在 `...` 展开之后长得不一样：
    // 前者会把父配置里那个真的闸**覆盖成 undefined**，而那正是子代理继承额度的那条链。
    expect('rateLimiter' in config).toBe(false);
  });

  it('填了就挂上，且与注册表给的是同一个实例', () => {
    const profile = { ...PLAIN, rpmLimit: 15 };

    const first = rateLimitConfigOf(profile, 'sk-1').rateLimiter;
    const second = rateLimitConfigOf(profile, 'sk-1').rateLimiter;

    expect(first).toBeDefined();
    expect(second).toBe(first);
  });

  /**
   * 用户手改得到 `config.json`，`model.profile.update` 那道校验绕得过去。非正整数在这里
   * **当场退化成不限流**，不能抛——core 对坏参数是装配期抛，那会把每一次运行都带走。
   * 与 `contextConfigOf` 对 `contextWindow` 的处置逐条同理。
   */
  it('手改出来的坏值退化成不限流，而不是把运行炸掉', () => {
    for (const rpmLimit of [0, -1, 1.5, Number.NaN]) {
      expect(rateLimitConfigOf({ ...PLAIN, rpmLimit }, 'sk-1')).toEqual({});
    }
  });
});
