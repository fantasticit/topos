/**
 * 派生会话记号文法的两半必须对得上：manifest 解析在 `@topos/plugin-contract`，生成与解析在
 * `@topos/core/protocol`（core 不依赖 contract，各持一份）。两份漂移的话，一个 manifest 收下了的
 * 记号可能在 core 那边生成即抛、或从来不被认作派生会话——症状是任务列表里多出用户没开过的对话。
 */
import { describe, expect, it } from 'vitest';

import { DERIVED_SESSION_MARK_PATTERN } from '@topos/core/protocol';
import { DERIVED_SESSION_MARK_GRAMMAR } from '@topos/plugin-contract';

describe('派生会话记号：contract 与 core 一致', () => {
  it('两份文法逐字相同', () => {
    expect([DERIVED_SESSION_MARK_GRAMMAR.source, DERIVED_SESSION_MARK_GRAMMAR.flags]).toEqual([
      DERIVED_SESSION_MARK_PATTERN.source,
      DERIVED_SESSION_MARK_PATTERN.flags,
    ]);
  });
});
