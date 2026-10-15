/**
 * 活动面板的**类别词**从哪来。
 *
 * 通用活动行的类别词由插件描述符给（`activity.kindLabel`），平台不新造（硬切 C6 之后面板上
 * 不再有任何一类由平台从措辞表取）。
 */
import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { activeDockViewOf } from '@/features/conversation/model/activity/active-dock.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';

describe('活动面板：类别词', () => {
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
    const item = activeDockViewOf(applyFrame(emptyTranscript(), frame).rows).items[0];

    expect(item?.kind === 'activity' ? [item.kindLabel.full, item.status] : []).toEqual([
      '同步任务',
      'blocked',
    ]);
  });
});
