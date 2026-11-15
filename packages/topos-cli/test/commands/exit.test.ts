/**
 * 退出码映射（tasks 5.2 / 5.3，design D6，spec「退出码区分伪成功」）。
 *
 * 这张表是**对外契约**：评测脚本靠码 3 与码 0 的区分来判负。
 * 因此这里不满足于"每个结局都有一个码"，而是逐条钉死"哪些码绝不能相等"。
 */
import { describe, expect, it } from 'vitest';
import { RUN_STATUSES, SANDBOX_ERROR_CODES } from '@topos/core';

import { EXIT_CODES } from '@/exit-codes.js';
import { SANDBOX_UNAVAILABLE_CODE, exitCodeOf } from '@/commands/exit.js';
import { runOutcomeOf } from '@/view/translate.js';
import { RUN_OUTCOMES } from '@/render/types.js';

const codeOf = (outcome: (typeof RUN_OUTCOMES)[number]): number =>
  exitCodeOf({ outcome, errorCode: undefined });

describe('退出码表', () => {
  it('每一种呈现结局都有一个码，没有漏网的结局', () => {
    expect(RUN_OUTCOMES.map(codeOf).every(Number.isInteger)).toBe(true);
  });

  it('只有正常结束是 0', () => {
    expect(RUN_OUTCOMES.filter((outcome) => codeOf(outcome) === EXIT_CODES.OK)).toEqual(['ok']);
  });

  it('中止有专属码，与一般运行错误分开', () => {
    expect(codeOf('interrupted')).toBe(EXIT_CODES.INTERRUPTED);
    expect(codeOf('interrupted')).not.toBe(codeOf('error'));
  });

  it('沙箱错误码与协议侧是同一个字面量——机检，不靠人记', () => {
    expect(SANDBOX_ERROR_CODES).toContain(SANDBOX_UNAVAILABLE_CODE);
  });

  it('没收到终态时报错误而不是成功：我们不知道它成没成', () => {
    expect(exitCodeOf({ outcome: undefined, errorCode: undefined })).toBe(EXIT_CODES.ERROR);
  });

  it('伪成功与被截断都不落在 0 上', () => {
    const successish = RUN_STATUSES.map(runOutcomeOf).filter(
      (outcome) => codeOf(outcome) === EXIT_CODES.OK,
    );

    expect(successish).toEqual(['ok']);
  });
});
