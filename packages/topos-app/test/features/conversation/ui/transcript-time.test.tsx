/**
 * **用户那一句下面写提交时刻，助手那一段下面写耗时与收场时刻。**
 *
 * ## 数据只有三处，别的都是猜的
 *
 *  1. **用户发出的时刻**：宿主在构造队列项时记下 `at`，实时帧与历史
 *     `user.message` 都沿用它。排队等待不会把它改成开始执行时刻。
 *  2. **助手这一段的耗时**：`run.finished` 的 `usage.wallMs`，即**整次运行的墙钟**
 *     （`loop/run.ts`：`run.started` 到收场，**含工具执行时间**），不是模型请求那一段。
 *  3. **助手收场时刻**：实时取 `run.finished` 帧头 `ts`，历史取持久的 `run.settled.at`。
 *
 * ## 两个坑各有一条用例守着
 *
 *  - **帧头的 `ts` 不是消息的时刻**。历史会话是宿主现投影出来的
 *    （`topos-host/src/history-replay.ts` 现编一份日志本），那批帧的 `ts` 是**此刻**。
 *    照抄它，昨天的对话会集体盖上今天的时刻戳，而屏幕上毫无破绽。
 *  - **回放的 `wallMs` 是假的 0**（`core/session/replay.ts` 收尾那一帧写死 0）。
 *    照抄它，每一段历史回答下面都会写「0 毫秒」。
 *
 * 断言落在 `data-*` 与数值上；要认措辞时**从格式化函数里取**，不在这里抄一份。
 */
import { cleanup, render } from '@testing-library/react';
import type { ServerFrame } from '@topos/core/protocol';
import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrameWith,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { FailureGroup } from '@/features/diagnostics/model/failure-groups.js';
import type { RunRecord } from '@/features/diagnostics/model/run-ledger.js';
import { FailureGroupList } from '@/features/diagnostics/ui/FailureGroupList.js';
import { durationTextOf, timeTextOf } from '@/shared/lib/moment-text.js';

afterEach(cleanup);

/** 一个固定的「今天」，免得用例在午夜前后自己翻车。 */
const TODAY = Date.UTC(2026, 7, 18, 9, 0, 0);
const SENT_AT = TODAY - 3 * 60_000;

function frame(seq: number, event: Record<string, unknown>, runId = 'r1'): ServerFrame {
  // 帧头的 `ts` 刻意给一个**离谱的此刻**：任何照抄它的实现都会当场露出来。
  return { v: 2, runId, seq, ts: TODAY, kind: 'event', event } as never;
}

function finished(seq: number, wallMs: number): ServerFrame {
  return frame(seq, {
    type: 'run.finished',
    status: 'ok',
    usage: {
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 1,
      wallMs,
    },
  });
}

function fold(frames: readonly ServerFrame[], replay = false): TranscriptState {
  return frames.reduce((state, one) => applyFrameWith(state, one, { replay }), emptyTranscript());
}

/*
 * **这里从前有一个 `userRow`**：拿 `local-user` 动作造一行带时刻的用户气泡。
 * 那条路没了（提交不再往对话流里画，见上面 `用户那一句的时刻` 那一段的原委），
 * 用户行现在一律由帧折出来——`fold([...])` 就是它。
 */

function paint(
  state: TranscriptState,
  historicalDurations?: readonly (number | undefined)[],
  historicalFinishedAts?: readonly (number | undefined)[],
): void {
  render(
    <TranscriptPane
      transcript={state}
      session={undefined}
      today={TODAY}
      {...(historicalDurations === undefined ? {} : { historicalDurations })}
      {...(historicalFinishedAts === undefined ? {} : { historicalFinishedAts })}
    />,
  );
}

describe('用户那一句的时刻', () => {
  /**
   * 提交时刻由宿主从队列项投影到 `NoticeEvent.at`，实时与历史共用同一字段。
   * 它不是开始执行时刻：排队几分钟之后才放行，这一格仍然要回答用户是什么时候发出的。
   */
  it('实时用户帧携带宿主记下的提交时刻', () => {
    const state = fold([
      frame(
        1,
        {
          type: 'notice',
          level: 'info',
          code: REPLAY_NOTICE_CODES.user,
          message: '帮我写报告',
          at: SENT_AT,
        },
        'user-1',
      ),
    ]);

    expect(state.rows.at(-1)?.role).toBe('user');
    expect(state.rows.at(-1)?.at).toBe(SENT_AT);

    paint(state);
    const shown = document.querySelector('[data-user-at]');
    expect(shown?.getAttribute('data-user-at')).toBe(String(SENT_AT));
    expect(shown?.textContent).toBe(timeTextOf(SENT_AT, TODAY));
  });

  it('回放出来的用户消息不吃帧头的 ts——那是宿主刚刚投影的时刻', () => {
    const state = fold(
      [
        frame(
          1,
          { type: 'notice', level: 'info', code: REPLAY_NOTICE_CODES.user, message: '昨天那件事' },
          'replay-s1',
        ),
      ],
      true,
    );

    expect(state.rows.at(-1)?.role).toBe('user');
    expect(state.rows.at(-1)?.at).toBeUndefined();

    paint(state);
    expect(document.querySelector('[data-user-at]')).toBeNull();
  });
});

describe('助手那一段的耗时', () => {
  it('取 run.finished 的 wallMs，落在这一段上', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      finished(2, 10_600),
    ]);

    expect(state.rows.some((row) => row.durationMs === 10_600)).toBe(true);

    paint(state);

    const shown = document.querySelector('[data-assistant-duration]');
    expect(shown?.getAttribute('data-assistant-duration')).toBe('10600');
    expect(shown?.textContent).toBe(durationTextOf(10_600));
  });

  it('耗时右侧显示本次运行的完成时刻', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      finished(2, 10_600),
    ]);

    paint(state);

    const shown = document.querySelector('[data-assistant-at]');
    expect(shown?.getAttribute('data-assistant-at')).toBe(String(TODAY));
    expect(shown?.textContent).toBe(timeTextOf(TODAY, TODAY));
  });

  /**
   * 收场那一帧**本来就不占屏幕**（`ok` 没有正文）。为了挂住耗时而让它活下来之后，
   * 它绝不能顺带画出一条空的提示行——那正是从前 `rowHasSurface` 在防的东西。
   */
  it('顺利收场的那一帧不额外画出一条空提示', () => {
    paint(
      fold([
        frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
        finished(2, 3_000),
      ]),
    );

    expect(document.querySelectorAll('[data-row="notice"]')).toHaveLength(0);
  });

  /** 失败那一帧照旧要说话——耗时是加上去的一行，不是把报错顶掉。 */
  it('失败收场时，报错与耗时都在', () => {
    paint(
      fold([
        frame(1, { type: 'message.delta', channel: 'answer', text: '在查' }),
        frame(2, {
          type: 'run.finished',
          status: 'error',
          error: { code: 'MODEL_CALL_FAILED', message: '端点没应答' },
          usage: {
            inputTokens: 1,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            turns: 1,
            wallMs: 800,
          },
        }),
      ]),
    );

    expect(document.querySelector('[data-notice-code="MODEL_CALL_FAILED"]')).not.toBeNull();
    expect(
      document.querySelector('[data-assistant-duration]')?.getAttribute('data-assistant-duration'),
    ).toBe('800');
  });

  it('回放那一帧的 wallMs 是假的 0，一律不认', () => {
    const state = fold(
      [
        frame(1, { type: 'message.delta', channel: 'answer', text: '昨天答过了' }, 'replay-s1'),
        finished(2, 0),
      ],
      true,
    );

    expect(state.rows.some((row) => row.durationMs !== undefined)).toBe(false);

    paint(state);
    expect(document.querySelector('[data-assistant-duration]')).toBeNull();
  });

  it('实时结束帧缺少耗时时仍保留运行结局', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '已完成' }),
      frame(2, { type: 'run.finished', status: 'ok', usage: {} }),
    ]);

    expect(state.rows.some((row) => row.runStatus === 'ok')).toBe(true);
    expect(state.rows.some((row) => row.durationMs !== undefined)).toBe(false);
    paint(state);
    expect(document.querySelectorAll('[data-row="notice"]')).toHaveLength(0);
  });

  it('历史记账里的真实墙钟补回对应助手轮次', () => {
    const state = fold(
      [frame(1, { type: 'message.delta', channel: 'answer', text: '昨天答过了' }, 'replay-s1')],
      true,
    );

    paint(state, [48_009]);

    const shown = document.querySelector('[data-assistant-duration]');
    expect(shown?.getAttribute('data-assistant-duration')).toBe('48009');
    expect(shown?.textContent).toBe(durationTextOf(48_009));
  });

  it('历史记账里的收场时刻补回对应助手轮次', () => {
    const state = fold(
      [frame(1, { type: 'message.delta', channel: 'answer', text: '昨天答过了' }, 'replay-s1')],
      true,
    );

    paint(state, [48_009], [SENT_AT]);

    const shown = document.querySelector('[data-assistant-at]');
    expect(shown?.getAttribute('data-assistant-at')).toBe(String(SENT_AT));
    expect(shown?.textContent).toBe(timeTextOf(SENT_AT, TODAY));
  });

  it('耗时序列已排除无正文运行，对齐可见助手轮次', () => {
    const state = fold(
      [frame(1, { type: 'message.delta', channel: 'answer', text: '第二次回答' }, 'r2')],
      true,
    );

    paint(state, [48_009]);

    expect(
      document.querySelector('[data-assistant-duration]')?.getAttribute('data-assistant-duration'),
    ).toBe('48009');
  });

  it('长历史的早期和当前轮次各自显示对应耗时', () => {
    const rows = [
      { id: 'old', kind: 'text' as const, seq: 1, frozen: true, text: '旧回答' },
      {
        id: 'user',
        kind: 'text' as const,
        seq: 2,
        frozen: true,
        text: '新问题',
        role: 'user' as const,
      },
      ...Array.from({ length: 399 }, (_, index) => ({
        id: `new-${index}`,
        kind: 'notice' as const,
        seq: index + 3,
        frozen: true,
        text: `新回答 ${index}`,
      })),
    ];

    paint({ ...emptyTranscript(), rows }, [111, 222]);

    expect(
      document
        .querySelector('[data-outline-target="old"] [data-assistant-duration]')
        ?.getAttribute('data-assistant-duration'),
    ).toBe('111');
    expect(
      document
        .querySelector('[data-outline-target="new-0"] [data-assistant-duration]')
        ?.getAttribute('data-assistant-duration'),
    ).toBe('222');
  });
});

/**
 * **同一个应用里只许有一种时刻写法。**
 *
 * 诊断页的失败清单先立的规矩：当天只摆时分秒，隔天补日期。谁再照抄一份，两处迟早
 * 分叉——而分叉的形态是同一台机器上同一个瞬间被写成两种样子，没有任何东西会报错。
 *
 * 转录里的用户时刻、助手收场时刻与诊断页共用 `timeTextOf`：同一台机器上同一个瞬间
 * 不能因为出现在不同界面就换一种写法。
 */
describe('时刻只有一种写法', () => {
  it('失败清单里的时刻走的是那个共用的格式化函数', () => {
    const run: RunRecord = {
      sessionId: 's1',
      runId: 'r9',
      status: 'error',
      errorCode: 'ECONNRESET',
      finishedAt: SENT_AT,
    };
    const group: FailureGroup = {
      key: 'error/ECONNRESET',
      status: 'error',
      errorCode: 'ECONNRESET',
      runs: [run],
      firstAt: SENT_AT,
      lastAt: SENT_AT,
    };

    render(
      <FailureGroupList
        groups={[group]}
        today={TODAY}
        onInspect={() => {
          /* 这条用例不点进去 */
        }}
      />,
    );
    const inDiagnostics = document.querySelector('[data-failed-run] [data-run-at]')?.textContent;

    expect(inDiagnostics).toBe(timeTextOf(SENT_AT, TODAY));
  });
});
