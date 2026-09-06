/**
 * **翻开一条历史会话，看到的应该是对话，不是记账。**
 *
 * ## 用户报的两条现象
 *
 * 1. 「每一个对话都展示『轮次0结束，run.settled』的消息」；
 * 2. 「每个历史对话都是先 topos 的空内容，然后用户消息，然后 topos 回复内容——
 *    第一个 topos 自己的空内容不应该展示」。
 *
 * ## 同一个根因
 *
 * 历史会话由 `@topos/core` 的 `replayEvents` 现投影出来。它对认不出的记录一律降级成
 * 一条 `topos.replay.<事件类型>` 的提示，**而那条降级本身是对的**——丢弃会让历史缺
 * 一块且毫无痕迹，诊断页正靠它把每一条记录都摆出来（`topos replay` 命令行同理）。
 *
 * 问题在于**对话流不是排障页**。那些提示的正文就是事件类型本身：
 *
 * - 开头那个"空内容"= `system.prompt` 降级成的一条，正文是字符串 `"system.prompt"`；
 * - 末尾那些 = `run.settled` 降级成的一条，正文是 `"run.settled"`；
 * - 「轮次 0 结束」= 轮次留痕（`topos.turn.ended`），它是每轮都记的记账事件。
 *
 * 所以修的是**客户端这一侧**（既有的"不占屏幕"机制），不动 core 的投影——那会
 * 连命令行与诊断页一起改掉，而它们要的正是完整的那一份。
 *
 * ## 判据落在"行"上，不落在"码"上
 *
 * 断言这些帧喂进去之后**转录里没有多出行**，而不是断言某个 code 在不在名单里：
 * 后者把实现细节抄成了判据，换一种静音写法就得跟着改，却测不出用户看不看得见。
 */
import { describe, expect, it } from 'vitest';

import type { ServerFrame } from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

/** 把一串事件按顺序喂进去，回到最终的转录状态。 */
function feed(events: readonly Record<string, unknown>[]): TranscriptState {
  return events.reduce<TranscriptState>(
    (state, event, index) =>
      applyFrame(state, {
        v: 1,
        runId: 'replay-s1',
        seq: index + 1,
        ts: 0,
        kind: 'event',
        event,
      } as unknown as ServerFrame),
    emptyTranscript(),
  );
}

/** 一条历史会话投影出来的典型帧序（照 `session/replay.ts` 的 `projectRecord`）。 */
const HISTORY = [
  { type: 'run.started', runId: 'replay-s1', sessionId: 's1' },
  // 系统提示词降级成的那一条——用户看到的"开头那个空内容"。
  { type: 'notice', level: 'info', code: 'topos.replay.system.prompt', message: 'system.prompt' },
  { type: 'notice', level: 'info', code: 'topos.turn.started', message: '轮次 0 开始' },
  { type: 'notice', level: 'info', code: 'topos.replay.user', message: '帮我改个 bug' },
  { type: 'message.delta', channel: 'answer', text: '好的，我看一下。', messageId: 'log-4' },
  { type: 'message.end', channel: 'answer', messageId: 'log-4' },
  { type: 'notice', level: 'info', code: 'topos.turn.ended', message: '轮次 0 结束' },
  { type: 'notice', level: 'info', code: 'topos.replay.run.settled', message: 'run.settled' },
];

describe('历史会话里的记账不占屏幕', () => {
  it('轮次留痕与回放降级提示都不产生行', () => {
    const rows = feed(HISTORY).rows;

    const texts = rows.map((row) => row.text ?? row.preview ?? '');
    expect(texts.some((text) => text.includes('轮次'))).toBe(false);
    expect(texts.some((text) => text.includes('run.settled'))).toBe(false);
    expect(texts.some((text) => text.includes('system.prompt'))).toBe(false);
  });

  /**
   * **用户当初说的那一句必须留着。** 它的码是 `topos.replay.user`，落在被静掉的
   * 前缀之内——保护它的是 `applyFrame` 里的**顺序**：那一条在静音判据之前就被
   * 分流成了用户行。这条用例钉住那个顺序，把它换到静音之后当场红。
   */
  it('用户那一句照常在，而且是用户行', () => {
    const rows = feed(HISTORY).rows;
    const user = rows.find((row) => row.role === 'user');

    expect(user?.text ?? user?.preview).toBe('帮我改个 bug');
  });

  it('助手说的话照常在', () => {
    const texts = feed(HISTORY).rows.map((row) => row.text ?? '');

    expect(texts.some((text) => text.includes('好的，我看一下'))).toBe(true);
  });

  /**
   * **序号不能因为静音而漏。** 漏了之后续传重发同一帧时，"这一帧见过没有"会答错。
   * 静音只该让它不占屏幕，不该让它没被记过。
   */
  it('被静掉的那些帧照旧记进序号', () => {
    expect(feed(HISTORY).lastSeq).toBe(HISTORY.length);
  });

  /** 真出事的提示不在静音之列——那一整类黄块里，只有记账那几种该消失。 */
  it('别的提示照常显示', () => {
    const rows = feed([
      { type: 'notice', level: 'warn', code: 'MODEL_RETRY', message: '模型调用失败，正在重试' },
    ]).rows;

    expect(rows.map((row) => row.text ?? row.preview ?? '').join()).toContain('正在重试');
  });
});
