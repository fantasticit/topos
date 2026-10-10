import { describe, expect, it } from 'vitest';
import { deriveMessages, replayEvents, type SessionEvent } from '@topos/core';
import { modelVisibleKeys } from '@topos/core/extension';
import { runScopedReplayFrameOf, type AgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import {
  EXTERNAL_AGENT_PLUGIN_ID,
  EXTERNAL_MESSAGE_EVENT,
  EXTERNAL_RESULT_EVENT,
  externalMessageSessionEvent,
  externalResultSessionEvent,
} from '@/session-events.js';
import { EXTERNAL_SPEECH_FRAME } from '@/conversation-message.js';

function body(events: readonly AgentEvent[]): readonly AgentEvent[] {
  return events.filter((event) => event.type !== 'notice' && event.type !== 'run.finished');
}

function replayOf(event: SessionEvent, agentEvents?: 'portable') {
  return body(
    replayEvents([{ seq: 1, value: event }], agentEvents === undefined ? {} : { agentEvents }),
  );
}

describe('事件名走平台命名空间', () => {
  it('message / result 由 pluginEventType 生成，不再是 topos.external-agent.*', () => {
    expect(EXTERNAL_MESSAGE_EVENT).toBe(pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'message'));
    expect(EXTERNAL_RESULT_EVENT).toBe(pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'result'));
  });
});

/**
 * 重开一条会话时，屏幕上那几条外部 Agent 的回复全部来自写入期封存的判定。**只许回放
 * 已落盘的正文**——core 原样展开封存帧，不回调本插件。
 */
describe('已发布消息', () => {
  const event = externalMessageSessionEvent(
    { key: 'instruction:public', instructionId: 'instruction', author: 'Codex', text: 'PUBLIC' },
    1,
  );

  it('桌面端按持久化作者与正文、归入那一轮重放；终端取标准回复', () => {
    const [framed] = replayOf(event);
    const scoped = runScopedReplayFrameOf(framed);
    expect(scoped?.runId).toBe('instruction');
    expect(scoped?.event).toMatchObject({
      unknownType: EXTERNAL_SPEECH_FRAME,
      payload: {
        speech: {
          messageId: 'instruction:public',
          speaker: { name: 'Codex' },
          text: 'PUBLIC',
          done: true,
        },
      },
    });
    expect(replayOf(event, 'portable')).toEqual([
      { type: 'message.delta', messageId: 'instruction:public', channel: 'answer', text: 'PUBLIC' },
      { type: 'message.end', messageId: 'instruction:public', channel: 'answer' },
    ]);
  });

  it('模型读到的就是落盘正文，且不经任何全局登记', () => {
    expect(deriveMessages('s', [{ seq: 1, value: event }]).messages[0]?.content).toEqual([
      { kind: 'text', text: 'PUBLIC' },
    ]);
    expect(modelVisibleKeys()).not.toContain(EXTERNAL_MESSAGE_EVENT);
    expect(modelVisibleKeys()).not.toContain(EXTERNAL_RESULT_EVENT);
  });
});

describe('结论事件', () => {
  it('对话里的结论：正文优先、剥掉本地文件链接，按记录的轮次重放；终端取展示文本', () => {
    const event = externalResultSessionEvent(
      {
        delivery: 'conversation',
        taskId: 't1',
        instructionId: 'instruction-8',
        agentName: 'Codex',
        status: 'completed',
        bodyText: '改了 [note.md](file:///tmp/note.md)',
        displayText: '外部执行结果：\n改了 note.md',
        text: '给模型的结论',
      },
      1,
    );
    const scoped = runScopedReplayFrameOf(replayOf(event)[0]);

    expect(scoped?.runId).toBe('instruction-8');
    expect(scoped?.event).toMatchObject({
      unknownType: EXTERNAL_SPEECH_FRAME,
      payload: {
        speech: {
          speaker: { name: 'Codex' },
          text: '改了 note.md',
          done: true,
          status: 'completed',
        },
      },
    });
    expect(replayOf(event, 'portable')).toMatchObject([
      { type: 'message.delta', text: '外部执行结果：\n改了 note.md' },
      { type: 'message.end' },
    ]);
    expect(deriveMessages('s', [{ seq: 1, value: event }]).messages[0]?.content).toEqual([
      { kind: 'text', text: '给模型的结论' },
    ]);
  });

  it('呈现流已经记过这一轮时封存 none，避免同一段说两遍', () => {
    const event = externalResultSessionEvent(
      { delivery: 'conversation', presentationRecorded: true, bodyText: '已记录', text: 'x' },
      1,
    );
    expect(replayOf(event)).toEqual([]);
  });

  it('工作项投递或没有正文的结论不封存展示判定，重放退回通用提示', () => {
    for (const entry of [
      { delivery: 'work', displayText: '工作项结论', text: 'x' },
      { delivery: 'conversation', bodyText: 7, text: 'x' },
    ]) {
      const event = externalResultSessionEvent(entry, 1);
      expect(Object.hasOwn(event, 'uiPresentation')).toBe(false);
      expect(replayOf(event)).toEqual([]);
    }
  });

  it('正文缺席时模型读到空串，与旧投影器逐字节一致', () => {
    const event = externalResultSessionEvent({ delivery: 'work' }, 1);
    expect(event.modelProjection).toEqual({
      version: 1,
      kind: 'operation',
      operation: { kind: 'message', role: 'user', content: [{ kind: 'text', text: '' }] },
    });
  });
});
