/**
 * **同一件事在面板上只出一条，哪怕转录里给了它两行。**
 *
 * 过渡期（硬切 C4 之后、C6 之前）同一个工作项可以同时有两行：owner 发的通用活动行
 * （`correlation.key` 是工作项标识）与转录里的成员行（`member::<成员>::<workId>`）。两行
 * **行标识本来就不同**，按它去重等于没去重；判据必须是它们指向的关联键。
 *
 * **留下的那一条要是带身份的那个**：成员行手里有成员名与专家（面板据此算图标与色调，与
 * 转录卡同源），通用行没有。这条判据与帧序无关。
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

const OWNER = '@fixture/ledger';

function activityRow(correlation: string): GuiRow {
  const type = pluginEventType(OWNER, 'activity');
  const frame = {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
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

function memberRow(member: string, workId: string): GuiRow {
  return {
    id: `member::${member}::${workId}`,
    kind: 'member',
    seq: 2,
    frozen: false,
    name: member,
    expert: 'researcher',
    status: 'running',
  };
}

describe('面板对同一件事只出一条', () => {
  it('通用活动行与成员行指向同一项时合成一条，留下的是带身份的成员行', () => {
    const view = activeDockViewOf([activityRow('w1'), memberRow('阿岚', 'w1')], []);
    expect(view.items.map((item) => item.kind)).toEqual(['member']);
  });

  it('先来的是成员行时同样只出一条，且仍是它', () => {
    const view = activeDockViewOf([memberRow('阿岚', 'w1'), activityRow('w1')], []);
    expect(view.items.map((item) => item.kind)).toEqual(['member']);
  });

  it('指向不同项的两行各自出一条', () => {
    const view = activeDockViewOf([activityRow('w1'), memberRow('阿岚', 'w2')], []);
    expect(view.items.map((item) => item.kind)).toEqual(['activity', 'member']);
  });
});
