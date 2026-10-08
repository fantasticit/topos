/**
 * 被拒命令的理由由界面组句（design §23.6「理由的文案」）。这里只断言**组句用了哪些
 * 数据**：引用了谁、没有泄露谁、下一步是否随对方能否停用而变——不断言措辞。
 */
import { describe, expect, it } from 'vitest';

import {
  rejectionReasonOf,
  UNKNOWN_PLUGIN_TITLE,
  type RejectionParty,
} from '@/features/capabilities/model/command-rejection.js';
import type { RejectedSlashCommand } from '@/features/capabilities/model/index.js';

const SELF = '@fixture/self';
const OTHER = '@fixture/other';

function partiesOf(table: Readonly<Record<string, RejectionParty>>) {
  return (id: string): RejectionParty => table[id] ?? { canDisable: false };
}

const CONFLICT: RejectedSlashCommand = {
  pluginId: SELF,
  name: 'summary',
  code: 'plugin-conflict',
  counterparts: [OTHER],
};

describe('rejectionReasonOf', () => {
  it('撞名理由引用对方的显示名称，不出现任何插件 id', () => {
    const reason = rejectionReasonOf(CONFLICT, {
      placement: 'catalog',
      partyOf: partiesOf({
        [SELF]: { title: '甲', canDisable: true },
        [OTHER]: { title: '乙', canDisable: true },
      }),
    });

    expect(reason.includes('乙')).toBe(true);
    expect(reason.includes(SELF) || reason.includes(OTHER)).toBe(false);
  });

  it('对方显示名称解析不到时用统一的降级名称，不回落成 id', () => {
    const reason = rejectionReasonOf(CONFLICT, {
      placement: 'catalog',
      partyOf: partiesOf({ [SELF]: { title: '甲', canDisable: true } }),
    });

    expect(reason.includes(UNKNOWN_PLUGIN_TITLE)).toBe(true);
    expect(reason.includes(OTHER)).toBe(false);
  });

  it('对方不可停用时下一步改变（只指向能停用的一方）', () => {
    const both = rejectionReasonOf(CONFLICT, {
      placement: 'catalog',
      partyOf: partiesOf({
        [SELF]: { title: '甲', canDisable: true },
        [OTHER]: { title: '乙', canDisable: true },
      }),
    });
    const onlySelf = rejectionReasonOf(CONFLICT, {
      placement: 'catalog',
      partyOf: partiesOf({
        [SELF]: { title: '甲', canDisable: true },
        [OTHER]: { title: '乙', canDisable: false },
      }),
    });
    const neither = rejectionReasonOf(CONFLICT, {
      placement: 'catalog',
      partyOf: partiesOf({
        [SELF]: { title: '甲', canDisable: false },
        [OTHER]: { title: '乙', canDisable: false },
      }),
    });

    expect(new Set([both, onlySelf, neither]).size).toBe(3);
  });

  it('同一插件挂在不同组时，指向停用按钮的位置不同', () => {
    const party = partiesOf({
      [SELF]: { title: '甲', canDisable: true },
      [OTHER]: { title: '乙', canDisable: true },
    });

    expect(rejectionReasonOf(CONFLICT, { placement: 'catalog', partyOf: party })).not.toBe(
      rejectionReasonOf(CONFLICT, { placement: 'capability', partyOf: party }),
    );
  });

  it('保留名理由引用占用方的显示名称', () => {
    const reason = rejectionReasonOf(
      { pluginId: SELF, name: 'plan', code: 'reserved-conflict', counterparts: [OTHER] },
      {
        placement: 'capability',
        partyOf: partiesOf({ [OTHER]: { title: '工作流', canDisable: true } }),
      },
    );

    expect(reason.includes('工作流')).toBe(true);
  });

  it('组尾无主卡的理由说明提供方（解析不到时用降级名称）', () => {
    const reason = rejectionReasonOf(
      { pluginId: SELF, name: 'x', code: 'invalid', counterparts: [] },
      { placement: 'orphan', partyOf: partiesOf({}) },
    );

    expect(reason.includes(UNKNOWN_PLUGIN_TITLE)).toBe(true);
    expect(reason.includes(SELF)).toBe(false);
  });
});
