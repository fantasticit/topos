/**
 * 结果卡侧通道（design §3.1）：按入参对象登记、取走即删；失败类别按码推。
 */
import { describe, expect, it } from 'vitest';

import { recordSearchCapture, takeSearchCapture } from '@/search-capture';
import { failureReasonOf, WebError } from '@/types';

const DONE = { kind: 'done', queries: ['甲'], sources: [], truncated: false } as const;

describe('侧通道', () => {
  it('按对象引用登记，取走一次即删；逐字相同的另一个对象取不到', () => {
    const input = { queries: ['甲'] };
    recordSearchCapture(input, DONE);

    expect(takeSearchCapture({ queries: ['甲'] })).toBeUndefined();
    expect(takeSearchCapture(input)).toEqual(DONE);
    expect(takeSearchCapture(input)).toBeUndefined();
  });

  it('入参不是对象时登记不了，也取不到', () => {
    recordSearchCapture('甲', DONE);

    expect([takeSearchCapture('甲'), takeSearchCapture(null)]).toEqual([undefined, undefined]);
  });
});

describe('失败类别', () => {
  it('显式给的优先；否则按码推，其余归网络失败', () => {
    expect([
      failureReasonOf(new WebError('WEB_PROVIDER_ERROR', '', 'timeout')),
      failureReasonOf(new WebError('WEB_BLOCKED_URL', '')),
      failureReasonOf(new WebError('WEB_ABORTED', '')),
      failureReasonOf(new WebError('WEB_PROVIDER_CREDENTIAL_MISSING', '')),
      failureReasonOf(new WebError('WEB_PROVIDER_ERROR', '')),
    ]).toEqual(['timeout', 'endpoint-blocked', 'cancelled', 'credential-missing', 'network']);
  });
});
