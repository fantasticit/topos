/**
 * **一次派出，转录里只占一块。**
 *
 * 实测形态（重放真实帧序得到的整屏文本）：
 *
 * ```
 * 派出专家  营销 · 调研竞品定价     ← subagent_start 的工具卡
 * 营销  [子代理]  已完成            ← 子代理卡
 * ```
 *
 * 同一次派出画了两遍，专家名与任务正文逐字重复；而子代理那张卡收起之后只剩专家名
 * 两个字（`processSummary` 只给成员补摘要，子代理行从来没有 `summary` 字段），
 * 夹在助手正文之间读起来像模型突然蹦出一个词。用户的原话是「看起来像子代理的内容
 * 串到主 agent 对话了」——帧流那一侧没有串（`subagent-frame-firewall` 钉着），
 * 串的是画法。
 *
 * ## 折叠的判据为什么不是配对
 *
 * 工具调用是**并发执行**的（core 的 `loop/pipeline.ts` 按泳道并行），同一批派出的
 * `tool.started` 与 `subagent.started` 在帧流上会交错，"工具行的下一行就是它的子代理
 * 行"这条假设当场不成立。而协议里两者没有共同键（`subagent.started` 不带 `callId`）。
 *
 * 判据因此落在**时序**上：`subagent.started` 由工具执行体在内部发出，必然早于
 * 这次调用的 `tool.finished`。于是
 *
 *  - 工具行**收场且没失败** → 子代理行必然已经在了，工具行让位；
 *  - 工具行**还在跑** → 子代理行可能还没到，留着它，屏幕上不能空窗；
 *  - 工具行**失败** → 从来没有过子代理行（专家名拼错在工具那一步就返回错误），
 *    留着它，否则一次没派成的派出在屏幕上一点痕迹都没有。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(() => {
  cleanup();
});

const SUB = 'e3c80b25-52c0-49c6-a55b-45bd7c0750b9';
const TASK = '调研竞品定价';

function frame(seq: number, event: Record<string, unknown>): never {
  return { kind: 'event', v: 2, ts: seq, runId: 'r1', seq, event } as never;
}

function feed(...events: readonly Record<string, unknown>[]): TranscriptState {
  return events.reduce(
    (state, event, at) => applyFrame(state, frame(at + 1, event)),
    emptyTranscript(),
  );
}

function paint(state: TranscriptState): void {
  render(<TranscriptPane transcript={state} session={undefined} />);
}

function blocksOf(kind: string): readonly Element[] {
  return [...document.querySelectorAll(`[data-row="${kind}"]`)];
}

/** 一次派出的三帧：发起、报到、收场。 */
function dispatch(id: string, expert: string, task: string, callId: string) {
  return {
    started: {
      type: 'tool.started',
      callId,
      kind: 'other',
      name: 'subagent_start',
      input: { expert, task },
    },
    reported: { type: 'subagent.started', id, expert, mode: 'one-shot', task },
    finished: {
      type: 'tool.finished',
      callId,
      kind: 'other',
      name: 'subagent_start',
      status: 'ok',
    },
  };
}

describe('派出成功之后，屏幕上只剩子代理那一块', () => {
  it('工具行让位，子代理行留下', () => {
    const one = dispatch(SUB, 'researcher', TASK, 'c1');
    paint(feed(one.started, one.reported, one.finished));

    expect(blocksOf('tool')).toHaveLength(0);
    expect(blocksOf('subagent')).toHaveLength(1);
  });

  it('并发三次派出（帧序交错）也只剩三块', () => {
    const trio = ['researcher', 'reviewer', 'writer'].map((expert, at) =>
      dispatch(`s${String(at)}`, expert, `调研${expert}`, `c${String(at)}`),
    );
    paint(
      feed(
        ...trio.map((one) => one.started),
        ...trio.map((one) => one.reported),
        ...trio.map((one) => one.finished),
      ),
    );

    expect(blocksOf('tool')).toHaveLength(0);
    expect(blocksOf('subagent')).toHaveLength(3);
  });
});

describe('该留着工具行的两种情形', () => {
  it('还在派、子代理行可能没到：不让位，屏幕上不许空窗', () => {
    const one = dispatch(SUB, 'researcher', TASK, 'c1');
    paint(feed(one.started));

    expect(blocksOf('tool')).toHaveLength(1);
  });

  it('派出失败（没有子代理行）：留着它，否则一点痕迹都没有', () => {
    paint(
      feed(
        {
          type: 'tool.started',
          callId: 'c1',
          kind: 'other',
          name: 'subagent_start',
          input: { expert: 'resercher', task: TASK },
        },
        {
          type: 'tool.finished',
          callId: 'c1',
          kind: 'other',
          name: 'subagent_start',
          status: 'error',
          error: { code: 'TOOL_FAILED', message: '没有这个专家', retryable: false },
        },
      ),
    );

    expect(blocksOf('tool')).toHaveLength(1);
    expect(blocksOf('subagent')).toHaveLength(0);
  });

  it('历史会话：一条子代理行都没有，谁也接不了手，工具行留着', () => {
    /*
     * 回放是**投影**不是录像：`core/session/replay.ts` 把 `assistant.message` 的
     * 工具调用投成 `tool.started`、把 `tool.result` 投成 `tool.finished`（`status`
     * 由 `isError` 给），而 `subagent.started` / `subagent.status` 是 agent 事件、
     * **日志里根本没有**。
     *
     * 这里造的正是"报告落盘之前就被掐掉"的那一次：日志里连 `subagent.report` 都没有
     * （那一条现在会投影成子代理行，见 `subagent-history-projection.test.tsx`）。
     * 于是这次派出的形状是「收场、没失败、却没有子代理行」——照实时那条规矩让位的话，
     * 昨天派过的那位专家在屏幕上一点痕迹都不剩。
     */
    paint(
      feed(
        {
          type: 'tool.started',
          callId: 'c1',
          kind: 'other',
          name: 'subagent_start',
          input: { expert: 'researcher', task: TASK },
        },
        {
          type: 'tool.finished',
          callId: 'c1',
          kind: 'other',
          name: 'subagent_start',
          status: 'ok',
        },
      ),
    );

    expect(blocksOf('tool')).toHaveLength(1);
    expect(blocksOf('subagent')).toHaveLength(0);
  });

  it('这次派出挂过审批：工具行是那份审批的落点，不让位', () => {
    const one = dispatch(SUB, 'researcher', TASK, 'c1');
    const state = feed(one.started, one.reported, one.finished);
    const withRequest: TranscriptState = {
      ...state,
      rows: [
        ...state.rows,
        {
          id: 'req-1',
          kind: 'request',
          seq: 9,
          frozen: true,
          requestType: 'permission',
          callId: 'c1',
          violationKind: 'path.outside-workspace',
        },
      ],
    };
    paint(withRequest);

    expect(blocksOf('tool')).toHaveLength(1);
    expect(document.querySelectorAll('[data-request]')).toHaveLength(1);
  });
});

describe('子代理那张卡收起来也说得出它在做什么', () => {
  function summaryOf(): string | null {
    return (
      document
        .querySelector('[data-row="subagent"] [data-process-summary]')
        ?.getAttribute('data-process-summary') ?? null
    );
  }

  it('跑着的时候摆的是它领的任务', () => {
    const one = dispatch(SUB, 'researcher', TASK, 'c1');
    paint(feed(one.started, one.reported, one.finished));

    expect(summaryOf()).toBe(TASK);
  });

  it('收场之后摆的是结论的第一行', () => {
    const one = dispatch(SUB, 'researcher', TASK, 'c1');
    paint(
      feed(one.started, one.reported, one.finished, {
        type: 'subagent.report',
        id: SUB,
        status: 'completed',
        summary: '定价集中在 99–199 元。\n差异在于是否含增值服务。',
      }),
    );

    expect(summaryOf()).toBe('定价集中在 99–199 元。');
  });
});
