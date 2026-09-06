/**
 * **有些提示对用户没有意义，不该占他的屏幕。**
 *
 * `MODEL_USAGE_FILLED`（"端点没有回传用量里的 cacheWriteTokens…"）是给**部署方**看的：
 * 它要说的是"把这几项声明给传输层，提醒即不再出现"。而如今绝大多数端点都不回传
 * 缓存那几项，于是它对每个用户、每个端点都会出现一次——用户什么都做不了，
 * 只学会了无视这一整类黄块，包括真出事那次。
 *
 * **不在 core 那边关掉**：那条提示进会话日志是对的（"模型可见即已记录"，
 * 用量补了零这件事必须留痕）。要关的只是"给不给人看"，而那是界面的判断。
 *
 * 判据落在**有没有生成可见的行**上，不落在渲染成什么样。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
  seenKeyOf,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function notice(seq: number, code: string, message: string): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'notice', level: 'warn', code, message },
  } as unknown as ServerFrame;
}

describe('用量补零那条提示', () => {
  it('不进屏幕', () => {
    const state = applyFrame(
      emptyTranscript(),
      notice(1, 'MODEL_USAGE_FILLED', '端点没有回传用量里的 cacheWriteTokens，本次按 0 记账。'),
    );

    expect(surfaceRows(state.rows)).toEqual([]);
  });

  it('也不留一行看不见的壳——它连行都不该有', () => {
    const state = applyFrame(
      emptyTranscript(),
      notice(1, 'MODEL_USAGE_FILLED', '端点没有回传用量里的 cacheWriteTokens。'),
    );

    expect(state.rows).toEqual([]);
  });

  it('去重照旧记得它来过——序号不能因为不显示就漏掉', () => {
    // 漏掉的话，续传重发同一帧时"这一帧见过没有"会答错。
    const state = applyFrame(emptyTranscript(), notice(7, 'MODEL_USAGE_FILLED', '补零'));

    expect(state.seen.has(seenKeyOf('r1', 7))).toBe(true);
    expect(state.lastSeq).toBe(7);
  });

  it('别的提示照常显示——不是把整类提示关掉了', () => {
    const state = applyFrame(
      emptyTranscript(),
      notice(1, 'MODEL_RETRY', '第 1 次尝试后等待重试。'),
    );

    expect(surfaceRows(state.rows).length).toBe(1);
  });

  /*
   * 判据只看**顶层** `code`，而协议里只有 `notice` 有这个字段——`error` 的码裹在
   * `error.code` 里。所以同一个码出现在一条 error 上时，它照常显示：这一条守的是
   * "静音是按码不是按类"，而不是"error 有豁免"（后者在实现上根本不需要一个分支，
   * 加了反而是一段杀不死的代码）。
   */
  it('同一个码出现在报错里时照常显示——静音按的是顶层码', () => {
    const state = applyFrame(emptyTranscript(), {
      v: 1,
      runId: 'r1',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: { type: 'error', error: { code: 'MODEL_USAGE_FILLED', message: '同码但是报错' } },
    } as unknown as ServerFrame);

    expect(surfaceRows(state.rows).length).toBe(1);
  });
});
