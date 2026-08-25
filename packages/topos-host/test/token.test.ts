/**
 * **控制面令牌本身**：怎么铸、长什么样、怎么比。
 *
 * `gates.test.ts` 已经钉了 `tokensEqual` 的两条行为（长度不等、`undefined`）。本文件补的是
 * 那两条测不出来的东西：**比较必须是定长的**，以及令牌的形状判定——后者是端点文件
 * 读回来时唯一能问的"这串东西是本运行时铸出来的吗"。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { isTokenShaped, mintToken, tokensEqual } from '@/token.js';

const TOKEN_SOURCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'token.ts',
);

describe('铸一把令牌', () => {
  it('每次都不一样——进程重启即换，这是轮换语义的全部实现', () => {
    expect(mintToken()).not.toBe(mintToken());
  });

  it('铸出来的东西自己认得出来', () => {
    expect(isTokenShaped(mintToken())).toBe(true);
  });

  it('长度足够：32 字节随机，十六进制之后 64 位', () => {
    expect(mintToken()).toHaveLength(64);
  });
});

describe('形状判定：盘上那串是不是一把令牌', () => {
  it.each([
    ['空串', ''],
    ['短一位', 'a'.repeat(63)],
    ['长一位', 'a'.repeat(65)],
    ['有大写十六进制以外的字符', `${'a'.repeat(63)}z`],
    ['不是字符串', 42],
    ['压根没给', undefined],
  ])('%s 不算令牌', (_label, value) => {
    expect(isTokenShaped(value)).toBe(false);
  });

  /*
   * **大写不算。** 铸的那一侧 `toString('hex')` 只产小写；放宽到大小写不敏感，
   * 等于让"同一把令牌有两种写法"，而定长比较是逐字符的，两种写法比不相等——
   * 于是形状判定说行、比较说不行，现场看起来像"令牌是错的"。
   */
  it('大写十六进制不算——铸的那一侧只产小写，放宽会造出比不相等的第二种写法', () => {
    expect(isTokenShaped(mintToken().toUpperCase())).toBe(false);
  });
});

/**
 * **定长比较：这件事断言不出来，所以断到结构那一层。**
 *
 * 计时侧信道只在统计上可观测，单元测试里一次短路比较与一次全量比较的**可见结果
 * 完全相同**——把它写成"跑一万次量时间"的用例，得到的是一条会在负载机器上随机变红
 * 的 flaky，而它照样测不出正确性。
 *
 * 断不出来的时候正确反应不是放宽，是**换一层去断言**（与 `atomic-write` 那条同一条纪律）：
 * 这里断的是实现形态——循环体里没有任何一条提前退出，且累积用的是按位或。改成
 * `if (a[i] !== b[i]) return false` 的那一刻，第一条就红。
 */
describe('比较是定长的，不许短路', () => {
  it('循环体里没有提前退出：没有 break，也没有第二个 return', async () => {
    const source = await readFile(TOKEN_SOURCE, 'utf8');
    const body = source.slice(source.indexOf('for ('), source.indexOf('return mismatch'));

    expect([/\bbreak\b/u.test(body), /\breturn\b/u.test(body)]).toEqual([false, false]);
  });

  it('累积用的是异或 + 按位或，不是逐个相等判断', async () => {
    const source = await readFile(TOKEN_SOURCE, 'utf8');
    const body = source.slice(source.indexOf('for ('), source.indexOf('return mismatch'));

    expect([body.includes('|='), body.includes('^')]).toEqual([true, true]);
  });

  /*
   * 行为那一侧同样要有：结构断言证明"没短路"，这一条证明"没短路的同时还是对的"。
   * 逐个位置各差一位——只比前几位的实现在这里会绿一片。
   */
  it('等长的两串里任意一位不同都判不相等', () => {
    const token = mintToken();

    const wrong = [...token].map((_char, index) => {
      const flipped = [...token];
      flipped[index] = token[index] === '0' ? '1' : '0';
      return tokensEqual(token, flipped.join(''));
    });

    expect(wrong.filter(Boolean)).toEqual([]);
  });

  it('一模一样的两串判相等——闸不是"永远说不"', () => {
    const token = mintToken();

    expect(tokensEqual(token, `${token}`)).toBe(true);
  });
});
