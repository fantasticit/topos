/**
 * 归属推断那几档告警的**中文说法**。
 *
 * 判据不是"这句话怎么写"（措辞随时会改），而是两条不会变的性质：**每一档都有说法**，
 * 且**说法里不留英文码**。屏幕上出现「归属推断遇到了 overlapping」时，用户读到的是
 * 一个他答不上来的实现细节。
 */
import { describe, expect, it } from 'vitest';

import { RUN_INSPECT_ISSUES } from '@topos/core/observability';

import { RUN_INSPECT_ISSUE_LABELS } from '@/features/diagnostics/model/run-inspect-labels.js';

describe('归属推断告警的说法', () => {
  /**
   * 全量覆盖。**登记表少一档时编译当场红**，而这条用例守的是另一件事：
   * 有人为了过编译随手填一个空串或干脆填上那个码本身。
   */
  it('每一档都有一句中文说法，且不把英文码漏出来', () => {
    const bad = RUN_INSPECT_ISSUES.filter((issue) => {
      const label = RUN_INSPECT_ISSUE_LABELS[issue];
      return label.trim() === '' || /[a-zA-Z]/.test(label);
    });

    expect(bad).toEqual([]);
  });

  it('登记表不多不少，正好是 core 认的那几档', () => {
    expect(Object.keys(RUN_INSPECT_ISSUE_LABELS).sort()).toEqual([...RUN_INSPECT_ISSUES].sort());
  });
});
