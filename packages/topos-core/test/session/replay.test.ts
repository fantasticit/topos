/**
 * 会话事件的重放投影规则：工具展示描述的历史重放，以及认不出的记录照旧降级。
 *
 * 「投影不得凭空拼接」在这里是硬约束：日志答不出来的东西，投影一个字都不许补。
 */
import { describe, expect, it } from 'vitest';

import { replayEvents } from '@/session/replay';
import type { SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationReceiptOf,
  toolPresentationReceiptPayload,
} from '@/protocol/tool-presentation';
import { digestOf } from '@/session/provenance';

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

describe('工具展示描述的历史重放', () => {
  it('物化未完成时隐藏原事实，只暴露会话级恢复状态', () => {
    const uiPresentation = { title: '连接外部服务', tone: 'indigo', icon: 'plug' } as const;
    const descriptorDigest = digestOf({
      owner: '@fixture/tool-owner',
      toolName: 'opaque-tool-name',
      uiPresentation,
    });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'c-pending', name: 'opaque-tool-name' }],
    };
    const events = replayEvents(
      recorded([
        message,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_PENDING_TYPE,
          payload: {
            type: TOOL_PRESENTATION_PENDING_TYPE,
            targetDigest: digestOf(message),
            calls: [
              {
                callId: 'c-pending',
                toolName: 'opaque-tool-name',
                owner: '@fixture/tool-owner',
                uiPresentation,
                descriptorDigest,
              },
            ],
          },
        },
      ]),
    );

    expect(events.some((event) => event.type === 'tool.started')).toBe(false);
    expect(
      events.filter(
        (event) => event.type === 'notice' && event.code === 'topos.replay.materialization-pending',
      ),
    ).toHaveLength(1);
    expect(
      events.some(
        (event) =>
          event.type === 'notice' &&
          event.code === `topos.replay.${TOOL_PRESENTATION_PENDING_TYPE}`,
      ),
    ).toBe(false);
  });

  it('完成标记到齐后投影原事实与回执，内部阶段标记不进入 transcript', () => {
    const uiPresentation = { title: '连接外部服务', tone: 'indigo', icon: 'plug' } as const;
    const descriptorDigest = digestOf({
      owner: '@fixture/tool-owner',
      toolName: 'opaque-tool-name',
      uiPresentation,
    });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'c-complete', name: 'opaque-tool-name' }],
    };
    const events = replayEvents(
      recorded([
        message,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_PENDING_TYPE,
          payload: {
            type: TOOL_PRESENTATION_PENDING_TYPE,
            targetDigest: digestOf(message),
            calls: [
              {
                callId: 'c-complete',
                toolName: 'opaque-tool-name',
                owner: '@fixture/tool-owner',
                uiPresentation,
                descriptorDigest,
              },
            ],
          },
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'c-complete',
            toolName: 'opaque-tool-name',
            owner: '@fixture/tool-owner',
            uiPresentation,
            descriptorDigest,
            targetSeq: 1,
            targetDigest: digestOf(message),
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
      ]),
    );

    expect(events.filter((event) => event.type === 'tool.started')).toHaveLength(1);
    expect(events.map(toolPresentationReceiptOf).filter(Boolean)).toHaveLength(1);
    expect(
      events.some(
        (event) =>
          event.type === 'notice' &&
          (event.code === `topos.replay.${TOOL_PRESENTATION_PENDING_TYPE}` ||
            event.code === `topos.replay.${TOOL_PRESENTATION_COMPLETED_TYPE}`),
      ),
    ).toBe(false);
  });

  it('校验追加回执绑定后恢复所有者展示数据，不改原工具调用', () => {
    const uiPresentation = {
      title: '连接外部服务',
      tone: 'indigo',
      icon: 'plug',
    } as const;
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'c-presented', name: 'opaque-tool-name' }],
    };
    const owner = '@fixture/tool-owner';
    const descriptorDigest = digestOf({
      owner,
      toolName: 'opaque-tool-name',
      uiPresentation,
    });
    const pending: SessionEvent = {
      type: 'extension',
      extType: TOOL_PRESENTATION_PENDING_TYPE,
      payload: {
        type: TOOL_PRESENTATION_PENDING_TYPE,
        targetDigest: digestOf(message),
        calls: [
          {
            callId: 'c-presented',
            toolName: 'opaque-tool-name',
            owner,
            uiPresentation,
            descriptorDigest,
          },
        ],
      },
    };
    const events = replayEvents(
      recorded([
        message,
        pending,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'c-presented',
            toolName: 'opaque-tool-name',
            owner,
            uiPresentation,
            descriptorDigest,
            targetSeq: 1,
            targetDigest: digestOf(message),
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
        {
          type: 'tool.result',
          callId: 'c-presented',
          name: 'opaque-tool-name',
          output: '完成',
        },
      ]),
    );

    expect(events.find((event) => event.type === 'tool.started')).toEqual({
      type: 'tool.started',
      callId: 'c-presented',
      kind: 'other',
      name: 'opaque-tool-name',
    });
    expect(events.map(toolPresentationReceiptOf).filter(Boolean)).toContainEqual({
      callId: 'c-presented',
      uiPresentation,
      owner,
    });

    const mismatched = replayEvents(
      recorded([
        message,
        pending,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'c-presented',
            toolName: 'opaque-tool-name',
            owner,
            uiPresentation,
            descriptorDigest,
            targetSeq: 1,
            targetDigest: 'not-the-message-digest',
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
      ]),
    );
    expect(mismatched.map(toolPresentationReceiptOf).filter(Boolean)).toEqual([]);
  });
});

describe('认不出的会话事件', () => {
  /** 其余认不出的记录**照旧降级**：新增一条规则不该顺手把别人的降级路径拆了。 */
  it('别的会话事件仍然降级成一条带码的提示', () => {
    const events = replayEvents(recorded([{ type: 'system.prompt', text: '你是 Topos。' }]));

    expect(
      events.some(
        (event) => event.type === 'notice' && event.code === 'topos.replay.system.prompt',
      ),
    ).toBe(true);
  });
});

describe('失败收场的重放（U01）', () => {
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 0,
    wallMs: 1,
  };
  const error = {
    code: 'MODEL_UNAUTHORIZED',
    message: '密钥无效',
    category: 'auth',
    origin: { sourceKey: 'src-a', sourceTitle: '来源甲' },
  };

  it('带完整错误的失败收场重放成一条 error 事件，原样带回类别与出处', () => {
    const events = replayEvents(
      recorded([{ type: 'run.settled', runId: 'r1', status: 'error', usage, steps: 0, error }]),
    );
    expect(events.filter((event) => event.type === 'error')).toEqual([{ type: 'error', error }]);
  });

  it('成功收场与老日志（无完整错误）不凭空编出失败块', () => {
    const events = replayEvents(
      recorded([
        { type: 'run.settled', runId: 'r1', status: 'ok', usage, steps: 1 },
        {
          type: 'run.settled',
          runId: 'r2',
          status: 'error',
          usage,
          steps: 0,
          errorCode: 'MODEL_UNAUTHORIZED',
        },
      ]),
    );
    expect(events.some((event) => event.type === 'error')).toBe(false);
  });
});

describe('插话的重放', () => {
  it('插话那一句投影出的用户提示带投递方式，普通的一句不带', () => {
    const events = replayEvents(
      recorded([
        { type: 'user.message', text: '开始' },
        { type: 'user.message', text: '换个方向', delivery: 'steer' },
      ]),
    );
    const users = events.filter(
      (event) => event.type === 'notice' && event.code === 'topos.replay.user',
    );

    expect(users.map((event) => (event as { delivery?: string }).delivery)).toEqual([
      undefined,
      'steer',
    ]);
  });
});
