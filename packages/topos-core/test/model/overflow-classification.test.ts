/**
 * 事前估算与事后识别是两件事，两件都要留着：估算不准（本地算不出端点的分词），
 * 而事后那条已经赔了一次往返。任何一条被另一条"顺手取代"，都会在真实运行里
 * 表现为——要么反复裁剪一个字段名写错的请求，要么一次本可续跑的运行直接终止。
 *
 * 本用例原在上下文插件的临近提醒用例里（`pressure.test.ts`）：被测对象是 core 的
 * `classifyFailure` 与 `CONTEXT_OVERFLOW_PHRASES`，改 core 才会变，故归 core。
 */
import { describe, expect, it } from 'vitest';
import { CONTEXT_OVERFLOW_PHRASES } from '@/model/overflow';
import { classifyFailure } from '@/model/retry';

describe('事后按措辞识别「已经撞墙」', () => {
  it('每一条登记的措辞样例都被分类为 context-overflow', () => {
    const categories = CONTEXT_OVERFLOW_PHRASES.map(
      (phrase) =>
        classifyFailure(Object.assign(new Error(phrase.sample), { status: 400 })).category,
    );

    expect(categories).toEqual(CONTEXT_OVERFLOW_PHRASES.map(() => 'context-overflow'));
  });
});
