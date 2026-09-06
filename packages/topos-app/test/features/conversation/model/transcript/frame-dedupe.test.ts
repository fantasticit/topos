/**
 * **转录的去重跟着运行走，不是跟着会话走。**
 *
 * 序号由服务端按**运行**计数（`createServerJournal({ runId })`，每次运行从头数）。
 * 而这里的 `seen` 集合活得和会话一样久——于是同一个会话的第二次运行，
 * 它的第 1 号帧撞上第一次留下的第 1 号，被当成重复丢掉：**用户说第二句话，
 * 界面上什么都不出现**。
 *
 * 同一次运行内的重复仍然要挡：断线续传会重发，挡不住就会让同一段内容出现两次。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

function frame(runId: string, seq: number, text: string): never {
  return {
    kind: 'event',
    runId,
    seq,
    event: { type: 'message.delta', channel: 'answer', text },
  } as never;
}

function feed(state: TranscriptState, frames: readonly never[]): TranscriptState {
  return frames.reduce(applyFrame, state);
}

describe('去重的作用域是一次运行', () => {
  it('第二次运行的第 1 号帧照样收——它不是第一次那条的重复', () => {
    const state = feed(emptyTranscript(), [
      frame('run-1', 1, '第一轮'),
      frame('run-2', 1, '第二轮'),
    ]);

    const text = state.rows.map((row) => row.text ?? '').join('');
    expect(text).toContain('第一轮');
    // 吞掉的话这里没有"第二轮"——用户说第二句话，界面上什么都不出现。
    expect(text).toContain('第二轮');
  });

  it('同一次运行内重复的序号仍然挡住——续传会重发', () => {
    const state = feed(emptyTranscript(), [
      frame('run-1', 1, '一段话'),
      frame('run-1', 1, '一段话'),
    ]);

    const text = state.rows.map((row) => row.text ?? '').join('');
    expect(text).toBe('一段话');
  });

  it('没带 runId 的帧退回按会话去重——老服务端不该因此重复渲染', () => {
    const nameless = (seq: number, text: string) =>
      ({ kind: 'event', seq, event: { type: 'message.delta', channel: 'answer', text } }) as never;

    const state = feed(emptyTranscript(), [nameless(1, '一段话'), nameless(1, '一段话')]);

    expect(state.rows.map((row) => row.text ?? '').join('')).toBe('一段话');
  });
});

/**
 * **行标识也得跟着运行走。**
 *
 * 去重换过作用域了，行标识没换：它仍是 `${kind}-${seq}`，而序号每次运行从头数。
 * 于是第二次运行的第 2 号帧编出的行叫 `think-2`，第一次那条也叫 `think-2`——
 * 两条**不同的**行拿到同一个 React key。用户实测到的就是一屏
 * `Encountered two children with the same key, 'think-2'`，而 React 对重复 key
 * 的处置是"行为未定义"：复用错元素、丢掉更新，长对话里越滚越乱。
 */
describe('行标识的作用域也是一次运行', () => {
  const reasoning = (runId: string, seq: number, text: string) =>
    ({
      kind: 'event',
      runId,
      seq,
      event: { type: 'message.delta', channel: 'reasoning', text },
    }) as never;
  const end = (runId: string, seq: number) =>
    ({
      kind: 'event',
      runId,
      seq,
      event: { type: 'message.end', channel: 'reasoning' },
    }) as never;

  it('两次运行各自的思考行不撞标识', () => {
    const state = feed(emptyTranscript(), [
      reasoning('run-1', 2, '第一轮在想'),
      end('run-1', 3),
      reasoning('run-2', 2, '第二轮在想'),
    ]);

    const ids = state.rows.map((row) => row.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('用户行与未知事件行同样不撞', () => {
    const notice = (runId: string, seq: number, message: string) =>
      ({
        kind: 'event',
        runId,
        seq,
        event: { type: 'notice', code: 'topos.replay.user-turn', message },
      }) as never;
    const unknown = (runId: string, seq: number) =>
      ({ kind: 'event', runId, seq, event: { type: 'zoink.frobnicate' } }) as never;

    const state = feed(emptyTranscript(), [
      notice('run-1', 1, '第一句'),
      unknown('run-1', 4),
      notice('run-2', 1, '第二句'),
      unknown('run-2', 4),
    ]);

    const ids = state.rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

/**
 * **重连会让服务端再回放一遍历史，转录不许翻倍。**
 *
 * sidecar 重启、网络抖一下，客户端都会重新 `attach`；而服务端只要内存里没有这个
 * 会话的帧，就会把日志重新投影一遍发过来。挡不住的话，用户每断一次线，昨天那段
 * 对话就在屏幕上多出一份。
 *
 * 挡住它的是「回放用**固定**的运行标识」这条性质（`replay-<sessionId>`）：同一个
 * 标识 + 同一批序号 = 命中去重。这条用例把它钉住——换成每次现编一个标识，
 * 上面那些照样绿，只有这条会红。
 */
describe('重连后的第二遍回放', () => {
  it('原样丢弃，不在屏幕上多出一份', () => {
    const history = [frame('replay-s1', 1, '昨天说的那件事'), frame('replay-s1', 2, '我记得')];
    const once = feed(emptyTranscript(), history);
    const twice = feed(once, history);

    const textOf = (state: TranscriptState): string =>
      state.rows.map((row) => row.text ?? '').join('');
    expect(textOf(twice)).toBe(textOf(once));
  });
});
