/**
 * **状态那一格必须句句是人话。**
 *
 * `processState` 的规矩是「认不出的原样返回」——协议里状态可扩展，将来长出新值时
 * 一个陌生的英文词比一个被吞掉的状态强得多。那条规矩没错，错的是**拿它当挡箭牌**：
 * 今天工作项的状态集是闭的（`WORK_STATUSES`），闭集里的每一个都该有中文。
 *
 * 实测漏的正是 `pending` ——工作项**最常见的那个初始状态**。用户屏幕上于是出现
 * 「已完成 / 失败 / pending」混排：三个词，两种语言，而其中最该看懂的是第三个
 * （"这一项还没开始"）。
 *
 * 这条用例把闭集逐个钉住。将来加状态时它会红，那正是要的——加值的人必须同时
 * 决定它叫什么。
 */
import { describe, expect, it } from 'vitest';

import { processState } from '@/shared/lib/process-names.js';

/** 工作项的状态闭集，与 `@topos/plugin-work` 的 `WORK_STATUSES` 对齐。 */
const WORK_STATUSES = ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'] as const;

/** 执行体那一侧还会出现的几个（运行中 / 已中断 / 完成的另一种拼法）。 */
const RUNTIME_STATUSES = ['running', 'completed', 'interrupted'] as const;

describe('状态词', () => {
  it('工作项那个闭集里，没有一个还剩着英文', () => {
    for (const status of WORK_STATUSES) {
      expect(processState(status)).not.toBe(status);
    }
  });

  it('执行体那几个同样有中文', () => {
    for (const status of RUNTIME_STATUSES) {
      expect(processState(status)).not.toBe(status);
    }
  });

  /**
   * **认不出的原样返回**这条不能因为补齐闭集就丢掉——它守的是"将来长出新值时
   * 不把状态吞掉"，与上面两条是一件事的两面。
   */
  it('闭集之外的原样返回', () => {
    expect(processState('some-future-status')).toBe('some-future-status');
  });
});
