/**
 * 活动面板的**类别词**从哪来。
 *
 * 通用活动行的类别词由插件描述符给（`activity.kindLabel`），平台不新造；过渡期的子代理 /
 * 团队成员两类（`active-dock-legacy.ts`）仍由平台从措辞表取，且两档互不相同——分不开两类
 * 等于没有这一格。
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
import { ASSIGNEE_LABELS, PROCESS_KIND_LABELS } from '@/shared/lib/process-names.js';

function rowOf(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { seq: 1, frozen: false, status: 'running', ...overrides };
}

function legacyLabels(): Record<string, string | undefined> {
  const rows: readonly GuiRow[] = [
    rowOf({ id: 'subagent-s1', kind: 'subagent', name: 'researcher' }),
    rowOf({ id: 'member::侦查手::m1', kind: 'member', name: '侦查手', expert: 'researcher' }),
  ];
  return Object.fromEntries(
    activeDockViewOf(rows, []).items.map((item) => [
      item.kind,
      item.kind === 'activity' ? item.kindLabel.full : item.kindLabel,
    ]),
  );
}

describe('活动面板：类别词', () => {
  it('过渡期两类各填得出一格，且互不相同', () => {
    const labels = legacyLabels();
    expect(Object.keys(labels).sort()).toEqual(['member', 'subagent']);
    expect(new Set(Object.values(labels).filter((one) => one !== undefined)).size).toBe(2);
  });

  it('子代理一档逐字取自 PROCESS_KIND_LABELS，不新造措辞', () => {
    expect(legacyLabels()['subagent']).toBe(PROCESS_KIND_LABELS['subagent']);
  });

  /**
   * 守的是**去重比得出来**：面板把类别与执行者两格逐字比对，重了就只留一格。一旦这里退回
   * `PROCESS_KIND_LABELS.member`，比对失效，成员卡上会同时出现两句说同一件事的话。
   */
  it('团队成员那一档逐字等于执行者表里的同一句话', () => {
    expect(legacyLabels()['member']).toBe(ASSIGNEE_LABELS['topos.team.member']);
  });

  it('通用活动行的类别词与状态原样取自描述符，平台不改写', () => {
    const type = pluginEventType('@fixture/sync', 'activity');
    const frame = {
      v: 2,
      runId: 'r1',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: unknownAgentEvent(type, {
        type,
        display: {
          title: '同步目录',
          key: 'k1',
          placement: 'activity',
          activity: { kindLabel: '同步任务', status: 'blocked' },
        },
      }),
    } as unknown as ServerFrame;
    const item = activeDockViewOf(applyFrame(emptyTranscript(), frame).rows, []).items[0];

    expect(item?.kind === 'activity' ? [item.kindLabel.full, item.status] : []).toEqual([
      '同步任务',
      'blocked',
    ]);
  });
});
