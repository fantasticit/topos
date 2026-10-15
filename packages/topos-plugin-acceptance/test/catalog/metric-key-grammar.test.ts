/**
 * 计量键文法的两半必须对得上（G5）：manifest 登记在 `@topos/plugin-contract`，事件上那一格的
 * 写入期校验在 `@topos/core`（core 不依赖 contract，各持一份）。两份漂移的话，一个 manifest 收下了
 * 的键在写事件时被整批拒写，或者资料页上永远对不上那张卡。
 */
import { describe, expect, it } from 'vitest';

import { EXTENSION_METRIC_KEY_PATTERN } from '@topos/core/extension';
import { METRIC_KEY_GRAMMAR } from '@topos/plugin-contract';

describe('计量键：contract 与 core 一致', () => {
  it('两份文法逐字相同', () => {
    expect([METRIC_KEY_GRAMMAR.source, METRIC_KEY_GRAMMAR.flags]).toEqual([
      EXTENSION_METRIC_KEY_PATTERN.source,
      EXTENSION_METRIC_KEY_PATTERN.flags,
    ]);
  });
});
