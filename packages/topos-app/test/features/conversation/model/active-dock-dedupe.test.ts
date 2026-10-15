/**
 * **同一件事在面板上只出一条，哪怕转录里给了它两行**（硬切 C6 之后只剩通用行之间的合并）。
 *
 * 两个插件可以为同一个工作项各发一条活动行（`correlation.key` 相同）。两行**行标识本来就不同**，
 * 按它去重等于没去重；判据是关联键。**留下的是依赖方**：它在依赖图上站在被依赖方之上、说得更具体；
 * 互不依赖的两行都保留——一个插件不能借撞键藏掉另一个插件的行。这条判据与帧序无关。
 */
import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { activeDockViewOf } from '@/features/conversation/model/activity/active-dock.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const LEDGER = '@fixture/ledger';
const ROSTER = '@fixture/roster';

/** 名册插件依赖账本插件。 */
const ROSTER_ON_LEDGER = {
  dependsOn: (dependent: string, dependency: string) =>
    dependent === ROSTER && dependency === LEDGER,
  disabled: () => false,
};

function activityRow(owner: string, correlation: string, seq = 1): GuiRow {
  const type = pluginEventType(owner, 'activity');
  const frame = {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: unknownAgentEvent(type, {
      type,
      display: {
        title: '核对口径',
        key: `item:${correlation}`,
        placement: 'activity',
        correlation: { key: correlation },
        activity: { kindLabel: '合成条目', status: 'running' },
      },
    }),
  } as unknown as ServerFrame;
  const row = applyFrame(emptyTranscript(), frame).rows[0];
  if (row === undefined) {
    throw new Error('这一帧本该建出一行');
  }
  return row;
}

function ownersOf(rows: readonly GuiRow[], plugins = ROSTER_ON_LEDGER): readonly string[] {
  return activeDockViewOf(rows, plugins).items.map((item) => item.owner);
}

describe('面板对同一件事只出一条', () => {
  it('两个插件指向同一项、且一方依赖另一方时合成一条，留下的是依赖方', () => {
    expect(ownersOf([activityRow(LEDGER, 'w1'), activityRow(ROSTER, 'w1', 2)])).toEqual([ROSTER]);
  });

  it('先来的是依赖方时同样只出一条，且仍是它', () => {
    expect(ownersOf([activityRow(ROSTER, 'w1'), activityRow(LEDGER, 'w1', 2)])).toEqual([ROSTER]);
  });

  it('指向不同项的两行各自出一条', () => {
    expect(ownersOf([activityRow(LEDGER, 'w1'), activityRow(ROSTER, 'w2', 2)])).toEqual([
      LEDGER,
      ROSTER,
    ]);
  });

  it('互不依赖的两个插件撞了键，两行都留', () => {
    const unrelated = { dependsOn: () => false, disabled: () => false };
    expect(
      ownersOf([activityRow(LEDGER, 'w1'), activityRow(ROSTER, 'w1', 2)], unrelated),
    ).toHaveLength(2);
  });
});
