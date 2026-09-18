import { describe, expect, it } from 'vitest';

import { cssFontStack } from '@/shared/theme/font-stack.js';

/**
 * **判据是「浏览器收不收这条声明」，不是「拼出来的串长什么样」。**
 *
 * 断言字面量等于某个串只是把实现抄一遍，改坏实现的同时改坏断言就照样绿。这里用
 * `style.fontFamily` 当判官：jsdom 的 cssstyle 按 CSS 语法校验 `font-family`，
 * **不合法的整条丢掉、读回来是空串**。同一条在真 Chrome 里量过，行为一致
 * （`OPPO Sans 4.0` 不加引号时计算值回落到 UA 字体）。
 */
function accepted(value: string): string {
  const element = document.createElement('div');
  element.style.fontFamily = value;
  return element.style.fontFamily;
}

describe('字体栈拼装', () => {
  /*
   * 用户报的就是这一格：本机装着 `OPPO Sans 4.0` 这个家族，在设置里填进去之后整个
   * 界面的字体纹丝不动。根因是 `4.0` 不是合法的 CSS 标识符，**整条 `font-family`
   * 当场作废**，于是回落到 UA 字体——而没有任何一处报错。
   */
  it('带数字段的家族名不加引号会被整条丢掉——这是本 bug 的根因', () => {
    expect(accepted('OPPO Sans 4.0')).toBe('');
  });

  it('拼过之后浏览器收下了', () => {
    expect(accepted(cssFontStack('OPPO Sans 4.0'))).not.toBe('');
  });

  it('逗号分隔的多个家族，只有该加的那个被加上引号', () => {
    const stacked = cssFontStack('OPPO Sans 4.0, Songti SC, sans-serif');

    expect(accepted(stacked)).not.toBe('');
    expect(stacked).toContain('Songti SC');
    /* 通用族一旦被引号包住就变成「找一个真叫 sans-serif 的字体」，那是另一回事。 */
    expect(stacked).not.toContain('"sans-serif"');
    expect(stacked).not.toContain("'sans-serif'");
  });

  /*
   * **`-apple-system` 不许被加引号。** 它不是一个真实存在的家族名，是 WebKit 认的
   * 一个关键字；包上引号之后就成了「找一个真叫 -apple-system 的字体」，找不到，
   * 于是这一档静默回落。它正是本仓 `--font` 缺省串的第一项——无脑全加引号会把
   * 今天好好的缺省字体一起改坏。
   */
  it('本来就合法的不去动它', () => {
    for (const value of [
      '-apple-system',
      'BlinkMacSystemFont',
      'Songti SC',
      'sans-serif',
      'ui-monospace',
      '-apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif',
    ]) {
      expect(cssFontStack(value), value).toBe(value);
    }
  });

  it('已经自己带引号的原样留着，不会被套两层', () => {
    const stacked = cssFontStack('"SF Mono", Menlo');

    expect(accepted(stacked)).not.toBe('');
    expect(stacked).not.toContain('""');
  });

  /*
   * **名字里带引号这一格这里判不了，如实记下来。**
   *
   * 拼出来的是 `"Say \"Hi\" 2.0"`。真 Chrome 收下了（`style.fontFamily` 原样读得
   * 回来，实测过），但 jsdom 的 cssstyle 不认字符串里的转义引号，读回来是空串。
   * 上面那个判官在这一格比浏览器严，**所以不能拿它的否决当实现的错**——
   * 为了讨好它去改实现，改坏的是真环境里的行为。
   *
   * 这里只守「转义这一步确实做了」，剩下那半由上面 Chrome 的实测背书。
   */
  it('名字里有引号时把引号转义掉，不让它提前结束那个串', () => {
    expect(cssFontStack('Say "Hi" 2.0')).toBe('"Say \\"Hi\\" 2.0"');
  });

  /* 空串意味着「没挑过」，调用方靠它决定撤不撤这一格，不能被拼成一个空引号。 */
  it('空串与只有分隔符的串拼出来仍是空串', () => {
    expect(cssFontStack('')).toBe('');
    expect(cssFontStack('  ')).toBe('');
    expect(cssFontStack(' , , ')).toBe('');
  });
});
