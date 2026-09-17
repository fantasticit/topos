// @vitest-environment jsdom
/**
 * 「执行时机」那一段收着还是展开着，**记在哪、记不住的时候怎么办**。
 *
 * 两头各钉一条：
 *
 *  1. **存储键是一个兼容事实，不是实现细节。** 改掉它等于把所有老用户已经表过的态
 *     一次性忘光，而屏幕上不会有任何东西说得出为什么——那段说明只是又冒出来了一次。
 *     因此这里断言的是键本身，而不只是"存进去又读得回来"。
 *  2. **存储不可用时不许炸，也不许假装记住了。** 私密窗口与禁用了站点数据的 WebView
 *     里，`localStorage` 这个名字在、碰一下才抛；只判 `typeof` 的写法在那一档下整页白屏。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  lifecycleNoticeOpen,
  rememberLifecycleNoticeOpen,
} from '@/surface/data/lifecycle-notice-preference.js';

const KEY = 'topos.automation.lifecycle-notice.v1';

const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function replaceStorage(value: unknown): void {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value });
}

beforeEach(() => {
  if (real !== undefined) {
    Object.defineProperty(globalThis, 'localStorage', real);
  }
  localStorage.clear();
});

afterEach(() => {
  if (real !== undefined) {
    Object.defineProperty(globalThis, 'localStorage', real);
  }
});

describe('执行时机说明的展开偏好', () => {
  it('没表过态时是展开的', () => {
    expect(localStorage.getItem(KEY)).toBe(null);
    expect(lifecycleNoticeOpen()).toBe(true);
  });

  it('收起写进约定的那个键，并且读得回来', () => {
    rememberLifecycleNoticeOpen(false);
    expect(localStorage.getItem(KEY)).toBe('collapsed');
    expect(lifecycleNoticeOpen()).toBe(false);
  });

  it('展开同样记下来——只记一个方向的话，展开会是一个下次就被忘掉的动作', () => {
    rememberLifecycleNoticeOpen(false);
    rememberLifecycleNoticeOpen(true);
    expect(localStorage.getItem(KEY)).toBe('expanded');
    expect(lifecycleNoticeOpen()).toBe(true);
  });

  it('认不得的值当作没表过态', () => {
    localStorage.setItem(KEY, 'whatever');
    expect(lifecycleNoticeOpen()).toBe(true);
  });

  it('存储整个不在时读回缺省，写入静默丢弃', () => {
    replaceStorage(undefined);
    expect(lifecycleNoticeOpen()).toBe(true);
    rememberLifecycleNoticeOpen(false);
    expect(lifecycleNoticeOpen()).toBe(true);
  });

  it('存储在、碰一下就抛时读回缺省，写入不抛', () => {
    let written = 0;
    replaceStorage({
      getItem() {
        throw new Error('拒绝访问站点数据');
      },
      setItem() {
        written += 1;
        throw new Error('拒绝访问站点数据');
      },
    });
    expect(lifecycleNoticeOpen()).toBe(true);
    rememberLifecycleNoticeOpen(false);
    expect(written).toBe(1);
    expect(lifecycleNoticeOpen()).toBe(true);
  });

  it('取存储这一下本身就抛时也接得住', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('拒绝访问站点数据');
      },
    });
    expect(lifecycleNoticeOpen()).toBe(true);
    rememberLifecycleNoticeOpen(false);
    expect(lifecycleNoticeOpen()).toBe(true);
  });
});
