/**
 * 内联上传的上限**必须真的装得下**。
 *
 * ## 为什么这一条不能靠界面那边的用例
 *
 * 面板那一侧测的是「按这个上限拒绝」，它拿 `maxInlineUploadBytes()` 算边界值——
 * 那是对的，它管的是行为。但**上限取值本身对不对**，那一层测不出来：把实现改成
 * 直接返回 32 MB，期望值跟着一起变，用例照样全绿（实测过，那个变异活了下来）。
 *
 * 所以这里换一个**不引用被测函数来表达**的判据：一份刚好到上限的文件，base64
 * 编完再套上信封，必须仍在控制面那条消息的上限之内。这是它存在的全部理由，
 * 而且算式怎么写都绕不过去。
 */
import { describe, expect, it } from 'vitest';

import { MAX_CONTROL_MESSAGE_BYTES, maxInlineUploadBytes } from '@/protocol/control-limits';

/** base64 把每 3 字节编成 4 个，不足 3 字节的那组补齐。 */
function base64LengthOf(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

describe('内联上传的上限', () => {
  /**
   * **核心性质**：顶格那一份编完之后装得下。
   *
   * 忘了算膨胀（直接把控制面上限当文件上限）的话，编完是 4/3 倍——约 42.7 MB，
   * 当场超过 32 MB，而后果是界面放行、连接被对面关掉。
   */
  it('顶格那份文件 base64 之后仍在控制面上限之内', () => {
    expect(base64LengthOf(maxInlineUploadBytes())).toBeLessThan(MAX_CONTROL_MESSAGE_BYTES);
  });

  /**
   * **还要留得下信封。** 载荷不是裸着发的，外面套着 JSON-RPC 的方法名、参数名与引号。
   * 只比"不超过"是不够的——那样刚好顶满时，信封的每一个字节都在越界。
   */
  it('顶格之后还剩得下装信封的余量', () => {
    const room = MAX_CONTROL_MESSAGE_BYTES - base64LengthOf(maxInlineUploadBytes());

    expect(room).toBeGreaterThan(1024);
  });

  /**
   * **不能保守到没意义。** 反方向的错误同样要挡：把上限设成 1 KB 也满足上面两条，
   * 但那样谁都传不了。控制面留了 32 MB，内联至少该用得上其中的一半。
   */
  it('也不能过度保守——至少要用得上控制面的一半', () => {
    expect(maxInlineUploadBytes()).toBeGreaterThan(MAX_CONTROL_MESSAGE_BYTES / 2);
  });
});
