import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@topos/core';
import { EXTERNAL_RESULT_EVENT } from '@/delivery.js';
import { EXTERNAL_MESSAGE_EVENT } from '@/conversation-message.js';
import { projectConversationReplay, projectConversationTextReplay } from '@/conversation-replay.js';

type Extension = Extract<SessionEvent, { type: 'extension' }>;
const extension = (extType: string, payload: Record<string, unknown>): Extension => ({
  type: 'extension',
  extType,
  at: 1,
  payload,
});

/**
 * 重开一条会话时，屏幕上那几条外部 Agent 的回复全部来自这里。**只许回放已落盘的正文**
 * ——投影时另拼一段，就等于给用户看一段日志里没有的话。
 */
describe('文本终端回放', () => {
  it('平台发布消息按持久化作者和正文恢复，桌面与命令行都可阅读', () => {
    const event = extension('topos.external-agent.message', {
      key: 'instruction:public',
      instructionId: 'instruction',
      author: 'Codex',
      text: 'PUBLIC_RESULT',
    });
    expect(projectConversationTextReplay(event, 'replay')?.[0]).toMatchObject({
      type: 'message.delta',
      text: 'PUBLIC_RESULT',
    });
    const replay = projectConversationReplay(event, 'replay');
    expect(JSON.stringify(replay)).toContain('instruction:public');
    expect(JSON.stringify(replay)).toContain('PUBLIC_RESULT');
    expect(JSON.stringify(replay)).toContain('Codex');
  });
  it('把落盘的展示正文按原样补成一次完整回复', () => {
    const events = projectConversationTextReplay(
      extension(EXTERNAL_RESULT_EVENT, { delivery: 'conversation', displayText: '外部结论正文' }),
      'msg-1',
    );

    expect(events).toEqual([
      { type: 'message.delta', messageId: 'msg-1', channel: 'answer', text: '外部结论正文' },
      { type: 'message.end', messageId: 'msg-1', channel: 'answer' },
    ]);
  });

  it('工作项投递的结论不进对话，别的扩展事件也一样不接', () => {
    expect(
      projectConversationTextReplay(
        extension(EXTERNAL_RESULT_EVENT, { delivery: 'work', displayText: '工作项结论' }),
        'msg-1',
      ),
    ).toBe(undefined);
    expect(
      projectConversationTextReplay(
        extension('topos.external-agent.execution', {
          delivery: 'conversation',
          displayText: '执行日志',
        }),
        'msg-1',
      ),
    ).toBe(undefined);
  });

  it('没有落盘展示正文时一个字都不补', () => {
    expect(
      projectConversationTextReplay(
        extension(EXTERNAL_RESULT_EVENT, { delivery: 'conversation', bodyText: '只有正文' }),
        'msg-1',
      ),
    ).toBe(undefined);
  });
});

describe('桌面端回放', () => {
  it('已落盘的呈现帧按记录的轮次回放，不重新推断归属', () => {
    const frame = { type: 'tool.call.begin', callId: 'other-run:1', name: 'shell' };

    const events = projectConversationReplay(
      extension('topos.external-agent.frame', { event: frame, instructionId: 'instruction-5' }),
      'msg-1',
    );

    expect(events).toEqual([
      {
        type: '$unknown',
        unknownType: 'topos.external-agent.replay-frame',
        payload: {
          type: 'topos.external-agent.replay-frame',
          event: frame,
          runId: 'instruction-5',
        },
      },
    ]);
  });

  it('呈现帧没有记录轮次时退回从帧自身推断，而不是丢掉归属', () => {
    const frame = { type: 'tool.call.begin', callId: 'instruction-6:1', name: 'shell' };

    const events = projectConversationReplay(
      extension('topos.external-agent.frame', { event: frame }),
      'msg-1',
    );

    expect(events?.[0]).toMatchObject({
      payload: { runId: 'instruction-6' },
    });
  });

  it('呈现流已经记过这一轮时不再补一条正文，避免同一段说两遍', () => {
    expect(
      projectConversationReplay(
        extension(EXTERNAL_RESULT_EVENT, {
          delivery: 'conversation',
          presentationRecorded: true,
          bodyText: '已由呈现流记录',
        }),
        'msg-1',
      ),
    ).toEqual([]);
  });

  it('正文优先于展示文本，并剥掉本地文件链接只留标题', () => {
    const events = projectConversationReplay(
      extension(EXTERNAL_RESULT_EVENT, {
        delivery: 'conversation',
        instructionId: 'instruction-8',
        agentName: 'Codex',
        status: 'completed',
        bodyText: '改了 [note.md](file:///tmp/note.md)',
        displayText: '外部执行结果：\n改了 note.md',
      }),
      'msg-9',
    );

    expect(events).toEqual([
      {
        type: '$unknown',
        unknownType: 'topos.external-agent.replay-frame',
        payload: {
          type: 'topos.external-agent.replay-frame',
          runId: 'instruction-8',
          event: {
            type: '$unknown',
            unknownType: EXTERNAL_MESSAGE_EVENT,
            payload: {
              type: EXTERNAL_MESSAGE_EVENT,
              messageId: 'msg-9',
              agent: 'Codex',
              text: '改了 note.md',
              done: true,
              replace: true,
              status: 'completed',
            },
          },
        },
      },
    ]);
  });

  it('没有正文时退回展示文本；没有记录轮次时不包回放帧', () => {
    const events = projectConversationReplay(
      extension(EXTERNAL_RESULT_EVENT, {
        delivery: 'conversation',
        displayText: '外部执行结果：\n已完成',
      }),
      'msg-2',
    );

    expect(events?.[0]).toMatchObject({
      unknownType: EXTERNAL_MESSAGE_EVENT,
      payload: { text: '外部执行结果：\n已完成', done: true, replace: true },
    });
    expect((events?.[0] as { payload: { status?: unknown } }).payload.status).toBe(undefined);
  });

  it('两处正文都不是字符串时不投影，别的扩展事件也不接', () => {
    expect(
      projectConversationReplay(
        extension(EXTERNAL_RESULT_EVENT, { delivery: 'conversation', bodyText: 7 }),
        'msg-1',
      ),
    ).toBe(undefined);
    expect(
      projectConversationReplay(
        extension(EXTERNAL_RESULT_EVENT, { delivery: 'work', displayText: '工作项结论' }),
        'msg-1',
      ),
    ).toBe(undefined);
    expect(
      projectConversationReplay(
        extension('topos.external-agent.frame', { event: null, instructionId: 'i' }),
        'msg-1',
      ),
    ).toBe(undefined);
  });
});
