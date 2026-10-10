/**
 * 实时卡实例在转录里的身份与成组（design §23.22）：身份是 (owner, key)，owner 由平台从帧类型解析；
 * 同 owner 同键后到者替换、位置取首帧；**别家插件的同一键替换不了这张卡**；连续的同 owner 同界面
 * 同组键实例收成一组，不同 owner 不进同一组。
 */
import { describe, expect, it } from 'vitest';

import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { groupInstances } from '@/features/conversation/model/transcript/transcript-groups.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const A = '@fixture/cards-a';
const B = '@fixture/cards-b';

function frame(seq: number, owner: string, display: unknown, runId = 'r1'): ServerFrame {
  const type = pluginEventType(owner, 'card');
  return {
    v: 2,
    runId,
    seq,
    ts: seq,
    kind: 'event',
    event: unknownAgentEvent(type, { type, display }),
  } as unknown as ServerFrame;
}

function text(seq: number, value: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'message.delta', channel: 'answer', text: value },
  } as unknown as ServerFrame;
}

function card(key: string, payload: unknown, group = 'g') {
  return { title: key, key, instance: { surface: 'cards', group, payload } };
}

function rowsOf(frames: readonly ServerFrame[]): readonly GuiRow[] {
  return frames.reduce(applyFrame, emptyTranscript()).rows;
}

describe('实时卡实例的身份', () => {
  it('同 owner 同键后到者整张替换、位置取首帧；别家插件的同一键另起一张，替换不了它', () => {
    const rows = rowsOf([
      frame(1, A, card('m1', { n: 1 })),
      frame(2, A, card('m2', { n: 1 })),
      frame(3, B, card('m1', { forged: true })),
      frame(4, A, card('m1', { n: 2 })),
    ]).filter((row) => row.kind === 'view');

    expect(rows.map((row) => [row.pluginOwner, row.viewKey, row.viewInstance?.payload])).toEqual([
      [A, 'm1', { n: 2 }],
      [A, 'm2', { n: 1 }],
      [B, 'm1', { forged: true }],
    ]);
  });

  it('不带键、界面为空或载荷超限的实例不成立（按通用卡画）', () => {
    const big = 'x'.repeat(70_000);
    const rows = rowsOf([
      frame(1, A, { title: '无键', instance: { surface: 'cards', payload: 1 } }),
      frame(2, A, { title: '空界面', key: 'k2', instance: { surface: '', payload: 1 } }),
      frame(3, A, { title: '超限', key: 'k3', instance: { surface: 'cards', payload: big } }),
    ]).filter((row) => row.kind === 'view');

    expect(rows.map((row) => row.viewInstance)).toEqual([undefined, undefined, undefined]);
    expect(rows.map((row) => row.view?.title)).toEqual(['无键', '空界面', '超限']);
  });
});

describe('实时卡实例的成组', () => {
  it('连续的同 owner 同界面同组键收成一组；隔了正文、换了组键或换了 owner 都另起一组', () => {
    const rows = rowsOf([
      frame(1, A, card('m1', 1)),
      frame(2, A, card('m2', 2)),
      frame(3, B, card('x1', 3)),
      frame(4, A, card('m3', 4, 'other')),
      text(5, '中间一句话'),
      frame(6, A, card('m4', 5)),
    ]).filter((row) => row.kind === 'view' || row.kind === 'text');

    const groups = groupInstances(rows).map((entry) =>
      Array.isArray(entry)
        ? (entry as readonly GuiRow[]).map((row) => row.viewKey)
        : (entry as GuiRow).kind,
    );
    expect(groups).toEqual([['m1', 'm2'], ['x1'], ['m3'], 'text', ['m4']]);
  });
});
