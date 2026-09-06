/**
 * 运行台账：**这个客户端见过哪几次运行、各自怎么收的场**。
 *
 * 它是诊断页 inspect 的入口——`run.inspect` 要 `sessionId` + `runId` 两个值，
 * 而界面此前哪一个都说不出来（`runId` 只被拿去拼 React key）。
 */
import { describe, expect, it } from 'vitest';

import type { ServerFrame } from '@topos/core/protocol';

import {
  appendRun,
  emptyLedger,
  failedRunsOf,
  runsOf,
} from '@/features/diagnostics/model/run-ledger.js';

function eventFrame(runId: string, seq: number, event: Record<string, unknown>): ServerFrame {
  return { kind: 'event', seq, runId, event } as unknown as ServerFrame;
}

function finished(runId: string, seq: number, body: Record<string, unknown>): ServerFrame {
  return eventFrame(runId, seq, { type: 'run.finished', usage: {}, ...body });
}

/** 带时刻的收场帧：`ts` 在帧头上，不在事件体里。 */
function finishedAt(
  runId: string,
  seq: number,
  ts: number,
  body: Record<string, unknown>,
): ServerFrame {
  return { ...(finished(runId, seq, body) as object), ts } as unknown as ServerFrame;
}

describe('运行台账', () => {
  it('见到带运行标识的帧就记一条，同一次运行不重复入账', () => {
    let ledger = emptyLedger();
    ledger = appendRun(ledger, 's1', eventFrame('r1', 1, { type: 'run.started', runId: 'r1' }));
    ledger = appendRun(ledger, 's1', eventFrame('r1', 2, { type: 'message.delta', text: 'x' }));

    expect(runsOf(ledger, 's1').map((run) => [run.runId, run.sessionId])).toEqual([['r1', 's1']]);
  });

  /**
   * **收场事实要落进台账**：没有它，诊断页只知道"有过这么一次运行"，说不出它是不是
   * 失败了——而那正是用户点进诊断页要问的第一件事。
   */
  it('收场时把终态、错误码、谁掐的一并记下', () => {
    let ledger = emptyLedger();
    ledger = appendRun(ledger, 's1', eventFrame('r1', 1, { type: 'run.started', runId: 'r1' }));
    ledger = appendRun(
      ledger,
      's1',
      finished('r1', 2, {
        status: 'error',
        error: { code: 'TOOL_EXECUTION_IMPOSSIBLE', message: '停了' },
      }),
    );
    ledger = appendRun(
      ledger,
      's1',
      finished('r2', 3, { status: 'interrupted', interruptedBy: '会话被归档' }),
    );

    expect(
      runsOf(ledger, 's1').map((run) => [run.runId, run.status, run.errorCode, run.interruptedBy]),
    ).toEqual([
      ['r1', 'error', 'TOOL_EXECUTION_IMPOSSIBLE', undefined],
      ['r2', 'interrupted', undefined, '会话被归档'],
    ]);
  });

  /**
   * **收场那一刻也要记下来。**
   *
   * 没有它，诊断页上「连着炸三次」与「三天里各炸一次」长得一模一样——而这两件事的
   * 处置完全不同。取的是**帧头上的 `ts`**（发送端的时刻），不是本机的 `Date.now()`：
   * 重连补发一批旧帧时，后者会给几天前的失败集体盖上此刻的时刻戳。
   */
  it('收场时刻取自帧头，不取本机时钟', () => {
    const ledger = appendRun(
      emptyLedger(),
      's1',
      finishedAt('r1', 2, 1_700_000_000_000, { status: 'error', error: { code: 'ECONNRESET' } }),
    );

    expect(runsOf(ledger, 's1')[0]?.finishedAt).toBe(1_700_000_000_000);
  });

  /** 帧上没带时刻就**不记**——编一个出来的话，那一列时间看着毫无破绽却全是假的。 */
  it('帧上没带时刻时不编一个', () => {
    const ledger = appendRun(emptyLedger(), 's1', finished('r1', 2, { status: 'error' }));

    expect(runsOf(ledger, 's1')[0]?.finishedAt).toBeUndefined();
  });

  /**
   * **老服务端不带 `runId` 的帧不入账。** 编一个标识出来的话，`run.inspect` 拿着它
   * 去问宿主必然扑空，而屏幕上那一条看起来和真的一模一样。
   */
  it('不带运行标识的帧一条都不记', () => {
    const ledger = appendRun(emptyLedger(), 's1', {
      kind: 'event',
      seq: 1,
      event: { type: 'message.delta', text: 'x' },
    } as unknown as ServerFrame);

    expect(runsOf(ledger, 's1')).toEqual([]);
  });

  it('两条会话各记各的，不串台', () => {
    let ledger = emptyLedger();
    ledger = appendRun(ledger, 's1', finished('r1', 1, { status: 'ok' }));
    ledger = appendRun(ledger, 's2', finished('r2', 1, { status: 'error' }));

    expect([runsOf(ledger, 's1').length, runsOf(ledger, 's2')[0]?.runId]).toEqual([1, 'r2']);
  });

  /**
   * 失败清单**只收已经收场且没收好的那些**。
   *
   * 还没收场的（没有终态）不算失败：它可能正跑着。把"在跑"和"死了"并成一档，
   * 用户每发一句话诊断页都会多出一条假的失败。
   */
  it('失败清单排除成功的与还没收场的，最近一次排在最前', () => {
    let ledger = emptyLedger();
    ledger = appendRun(ledger, 's1', finished('r1', 1, { status: 'ok' }));
    ledger = appendRun(
      ledger,
      's1',
      finished('r2', 2, { status: 'error', error: { code: 'MODEL_CALL_FAILED' } }),
    );
    ledger = appendRun(ledger, 's1', finished('r3', 3, { status: 'max_turns' }));
    ledger = appendRun(ledger, 's1', eventFrame('r4', 4, { type: 'run.started', runId: 'r4' }));

    expect(failedRunsOf(ledger).map((run) => run.runId)).toEqual(['r3', 'r2']);
  });
});
