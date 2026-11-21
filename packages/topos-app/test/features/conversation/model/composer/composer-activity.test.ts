import { describe, expect, it } from 'vitest';
import {
  REPLAY_NOTICE_CODES,
  PROTOCOL_MAJOR_VERSION,
  unknownAgentEvent,
  type AgentEvent,
  type ServerFrame,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import { composerActivityOf } from '@/features/conversation/model/composer/composer-activity.js';
import { applyFrame, emptyTranscript } from '@/features/conversation/model/transcript/index.js';
import { applyEnvelope, emptyLive } from '@/app/composition/live-state.js';

const session = { sessionId: 'session-a', phase: 'running' as const };
const run = { sessionId: session.sessionId, runId: 'run-a' };
function frame(seq: number, event: AgentEvent, runId = run.runId): ServerFrame {
  return { v: PROTOCOL_MAJOR_VERSION, kind: 'event', seq, ts: seq, runId, event };
}
function activity(frames: readonly ServerFrame[]) {
  return composerActivityOf(session, [run], frames.reduce(applyFrame, emptyTranscript()).rows);
}
function speech(seq: number, channel: 'thinking' | 'answer', runId = run.runId) {
  return frame(
    seq,
    unknownAgentEvent(pluginEventType('@test/source', 'speech'), {
      speech: {
        messageId: channel,
        channel,
        text: '增量',
        done: false,
        speaker: { name: '执行者' },
      },
    }),
    runId,
  );
}
const pending = frame(1, { type: 'tool.pending', callId: 'call-a', name: 'test_op', bytes: 1 });
const thought = frame(2, { type: 'message.delta', channel: 'reasoning', text: '推理增量' });
const answer = frame(3, { type: 'message.delta', channel: 'answer', text: '正文增量' });

describe('当前运行最近活动驱动输入区', () => {
  it('追加排队输入后仍跟随正在执行的运行，直到下一轮出现输出', () => {
    const queued = frame(
      1,
      {
        type: 'notice',
        code: REPLAY_NOTICE_CODES.user,
        level: 'info',
        message: '稍后执行',
      },
      'queued-input',
    );
    let live = emptyLive();
    const consume = (value: ServerFrame) => {
      live = applyEnvelope(live, { type: 'frame', sessionId: session.sessionId, frame: value });
      return composerActivityOf(
        session,
        live.runs[session.sessionId] ?? [],
        live.transcripts[session.sessionId]!.rows,
      );
    };
    expect(consume(thought)).toBe('thinking');
    expect(consume(queued)).toBe('thinking');
    expect(consume(answer)).toBe('writing');
    expect(
      consume(
        frame(
          2,
          { type: 'message.delta', channel: 'reasoning', text: '下一轮思考' },
          'queued-input',
        ),
      ),
    ).toBe('thinking');
  });
  it('工具准备之后的思考与正文能够接替阶段，不被未结束工具锁住', () => {
    expect(activity([pending])).toBe('working');
    expect(activity([pending, thought])).toBe('thinking');
    expect(activity([pending, thought, answer])).toBe('writing');
  });
  it('同轮署名思考与正文使用公开 speech 投影后参与阶段判断', () => {
    expect(activity([speech(1, 'thinking')])).toBe('thinking');
    expect(activity([speech(1, 'thinking'), speech(2, 'answer')])).toBe('writing');
  });
  it('新的工具准备会接替较早文本，工具结束后不会复活旧文本阶段', () => {
    const tool = frame(4, {
      type: 'tool.started',
      callId: 'call-b',
      name: 'test_op',
      kind: 'function',
    });
    const end = frame(5, {
      type: 'tool.finished',
      callId: 'call-b',
      status: 'ok',
      kind: 'function',
      name: 'test_op',
    });
    expect(activity([answer, tool])).toBe('working');
    expect(activity([answer, tool, end])).toBe('working');
  });
  it('文本封存后回到未知运行阶段，直到下一个增量到达', () => {
    const end = frame(4, { type: 'message.end', channel: 'answer' });
    expect(activity([answer, end])).toBe('working');
  });
  it('历史、其他运行与用户输入不能覆盖当前思考', () => {
    const old = speech(99, 'answer', 'older-run');
    const user = frame(100, {
      type: 'notice',
      code: REPLAY_NOTICE_CODES.user,
      level: 'info',
      message: '用户输入',
    });
    expect(activity([thought, old, user])).toBe('thinking');
  });
  it('同一段更新后的 seq 胜过数组中排在后面的旧正文段', () => {
    const next = frame(4, { type: 'message.delta', channel: 'reasoning', text: '继续推理' });
    expect(activity([thought, answer, next])).toBe('thinking');
  });
  it('排队、待确认和终态仍由会话 phase 控制', () => {
    const rows = [thought].reduce(applyFrame, emptyTranscript()).rows;
    expect(composerActivityOf({ ...session, phase: 'queued' }, [run], rows)).toBe('queued');
    expect(composerActivityOf({ ...session, phase: 'needs-input' }, [run], rows)).toBe('waiting');
    expect(composerActivityOf({ ...session, phase: 'idle' }, [run], rows)).toBeUndefined();
    expect(composerActivityOf({ ...session, phase: 'error' }, [run], rows)).toBeUndefined();
  });
  it('缺少当前运行、台账已收场或会话不匹配时不推测历史阶段', () => {
    const rows = [thought].reduce(applyFrame, emptyTranscript()).rows;
    expect(composerActivityOf(session, [], rows)).toBe('working');
    expect(composerActivityOf(session, [{ ...run, status: 'ok' }], rows)).toBe('working');
    expect(composerActivityOf(session, [{ ...run, sessionId: 'other' }], rows)).toBe('working');
  });
});
