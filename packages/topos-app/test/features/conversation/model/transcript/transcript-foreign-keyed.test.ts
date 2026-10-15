/**
 * 命名空间扩展帧的通用渲染规则（G2 / U6，design §23.8）。
 *
 * 只对 `plugin.<pluginKey>.<local>` 帧生效；owner 由平台从类型里解析，插件自报不算。
 * 同 (owner, key) 后到者整张替换、位置取首帧；`absorbsToolCallId` 只能藏同 owner 的工具卡；
 * 不带描述的命名空间帧只记序号不出行。
 */
import { describe, expect, it } from 'vitest';

import {
  parseServerFrame,
  toolPresentationReceiptPayload,
  type ServerFrame,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

const OWNER_A = '@fixture/owner-a';
const OWNER_B = '@fixture/owner-b';

function frame(seq: number, event: Record<string, unknown>, runId = 'r1'): ServerFrame {
  const decoded = parseServerFrame({ v: 2, seq, ts: seq, runId, kind: 'event', event });
  if (!decoded.ok) {
    throw new Error(`这一帧本该解得出来：${decoded.error.message}`);
  }
  return decoded.frame;
}

function display(owner: string, local: string, body: Record<string, unknown>) {
  const type = pluginEventType(owner, local);
  return { type, ...body };
}

function fold(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

function toolFrames(seq: number, callId: string, owner: string): readonly ServerFrame[] {
  return [
    frame(seq, { type: 'tool.started', callId, kind: 'other', name: 'synthetic_tool', input: {} }),
    frame(seq + 1, {
      ...toolPresentationReceiptPayload({
        callId,
        owner,
        uiPresentation: { title: '合成工具', tone: 'cyan', icon: 'puzzle' },
      }),
    }),
  ];
}

describe('命名空间帧的键控替换', () => {
  it('同 owner 同键：后到者整张替换先到者，位置取首帧', () => {
    const state = fold([
      frame(1, display(OWNER_A, 'board', { display: { title: '第一版', key: 'k1' } })),
      frame(2, { type: 'message.delta', channel: 'text', messageId: 'm1', text: '中间的话' }),
      frame(3, display(OWNER_A, 'board', { display: { title: '第二版', key: 'k1' } })),
    ]);
    const views = state.rows.filter((row) => row.kind === 'view');

    expect(views.map((row) => row.view?.title)).toEqual(['第二版']);
    expect(state.rows.findIndex((row) => row.kind === 'view')).toBe(0);
    expect(state.lastSeq).toBe(3);
  });

  it('同键不同 owner 各占一行；非命名空间帧的 key 不生效', () => {
    const state = fold([
      frame(1, display(OWNER_A, 'board', { display: { title: '甲', key: 'k1' } })),
      frame(2, display(OWNER_B, 'board', { display: { title: '乙', key: 'k1' } })),
      frame(3, { type: 'fixture.legacy-card', display: { title: '旧一', key: 'k1' } }),
      frame(4, { type: 'fixture.legacy-card', display: { title: '旧二', key: 'k1' } }),
    ]);

    expect(state.rows.filter((row) => row.kind === 'view').map((row) => row.view?.title)).toEqual([
      '甲',
      '乙',
      '旧一',
      '旧二',
    ]);
  });

  it('键控替换跨运行生效：同一会话里后一轮的快照替换前一轮那张', () => {
    const state = fold([
      frame(1, display(OWNER_A, 'board', { display: { title: '上一轮', key: 'k1' } }), 'r1'),
      frame(1, display(OWNER_A, 'board', { display: { title: '这一轮', key: 'k1' } }), 'r2'),
    ]);

    expect(state.rows.filter((row) => row.kind === 'view').map((row) => row.view?.title)).toEqual([
      '这一轮',
    ]);
  });
});

describe('命名空间帧不带描述', () => {
  it('只记序号不出行；非命名空间的同形帧仍退回通用提示行', () => {
    const silent = fold([frame(1, display(OWNER_A, 'tick', { message: '内部心跳' }))]);
    expect(silent.rows).toEqual([]);
    expect(silent.lastSeq).toBe(1);

    const legacy = fold([frame(1, { type: 'fixture.tick', message: '旧插件' })]);
    expect(legacy.rows.map((row) => row.kind)).toEqual(['unknown']);
  });
});

describe('absorbsToolCallId 只藏同 owner 的工具卡', () => {
  it('同 owner：卡片替工具卡说话，工具行不再上屏', () => {
    const state = fold([
      ...toolFrames(1, 'call-1', OWNER_A),
      frame(
        3,
        display(OWNER_A, 'board', { display: { title: '看板', absorbsToolCallId: 'call-1' } }),
      ),
    ]);

    expect(surfaceRows(state.rows).map((row) => row.kind)).toEqual(['view']);
  });

  it('跨 owner：插件 B 藏不掉插件 A 的调用', () => {
    const state = fold([
      ...toolFrames(1, 'call-1', OWNER_A),
      frame(
        3,
        display(OWNER_B, 'board', { display: { title: '看板', absorbsToolCallId: 'call-1' } }),
      ),
    ]);

    expect(surfaceRows(state.rows).map((row) => row.kind)).toEqual(['tool', 'view']);
  });

  it('卡片先于回执到达：回执一到、owner 对上，工具行照样隐藏', () => {
    const [started, receipt] = toolFrames(1, 'call-1', OWNER_A);
    const state = fold([
      started as ServerFrame,
      frame(
        2,
        display(OWNER_A, 'board', { display: { title: '看板', absorbsToolCallId: 'call-1' } }),
      ),
      { ...(receipt as ServerFrame), seq: 3 },
    ]);

    expect(surfaceRows(state.rows).map((row) => row.kind)).toEqual(['view']);
  });

  it('工具没有 owner 回执时不隐藏', () => {
    const state = fold([
      frame(1, { type: 'tool.started', callId: 'call-1', kind: 'other', name: 'Read', input: {} }),
      frame(
        2,
        display(OWNER_A, 'board', { display: { title: '看板', absorbsToolCallId: 'call-1' } }),
      ),
    ]);

    expect(surfaceRows(state.rows).map((row) => row.kind)).toEqual(['tool', 'view']);
  });
});
