/**
 * **重开应用之后，昨天那个子代理还在，而且还点得开。**
 *
 * ## 它守的是哪一半
 *
 * `subagent-log-view.test.tsx` 守的是入口本身（在飞与已收尾两张卡上都在、点开读的是
 * 子代理自己那条会话、拉不到时明确降级）。那一份**手工造行**，因此它对"这些行是从
 * 哪儿来的"一无所知——而历史会话里那些行**根本不存在**：三个 `subagent.*` 是 agent
 * 事件、跑完就散，日志里只剩一条 `subagent.report`。
 *
 * 于是那个功能此前只在"你恰好还没关窗口"时有用，而它的招牌场景恰恰相反：用户看完
 * 结论、过一会儿觉得不对，**重开应用**去查它是怎么得出来的。
 *
 * 这一份从**会话事件**出发，走 `replayEvents` → 服务端日志本 → `applyFrame` → 渲染
 * 整条链。链上任一环改了形状（core 换个投影规则、界面这边挪走那一支、行标识或会话
 * 标识的拼法变了）它都会红，而那几处各自都不会报错——失败形态是入口安静地指到一条
 * 不存在的会话，屏幕上只写「尚未留下记录」。
 *
 * ## 判据不落在文案上
 *
 * 断的是**有没有那一行、它的标识拼出来是哪条会话、入口在不在、点开要的是谁**，
 * 以及"缺席的东西有没有被编出来"。一个界面自己写的词都不断。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { replayEvents } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import type { SessionReplay } from '@topos/core/observability';
import { childSessionIdOf } from '@topos/plugin-subagent/session-id';

import { TranscriptPane } from '@/AppTranscript.js';
import type { SubagentLogPort } from '@/subagent-log.js';
import { subagentSessionIdOf } from '@/subagent-log.js';
import { applyFrame, emptyTranscript, type TranscriptState } from '@/transcript-model.js';

afterEach(cleanup);

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const SUBAGENT_ID = 'e3c80b25-52c0-49c6-a55b-45bd7c0750b9';
const TASK = '调研竞品定价';
const CONCLUSION = '三家里最便宜的是甲。';

/** 落盘的是**进模型上下文的全文**：包裹说明 + 结论（`renderSubagentReport` 的产物）。 */
const REPORT_TEXT = [
  `子代理 #${SUBAGENT_ID} 已完成，以下是它的报告（只有结论，它的中间过程不在这里）：`,
  CONCLUSION,
].join('\n');

/**
 * 一条**跑过一次子代理**的会话日志，逐条照抄盘上那份 `events-00000.jsonl` 的形状。
 *
 * 注意这里面**没有任何 `subagent.started` / `subagent.status`**——那正是这份用例的
 * 全部前提：它们是 agent 事件，一个字都不落盘。
 */
const HISTORY: readonly Record<string, unknown>[] = [
  { type: 'session.started', sessionId: PARENT },
  { type: 'user.message', text: '查一下竞品定价' },
  {
    type: 'assistant.message',
    text: '',
    toolCalls: [
      { callId: 'c1', name: 'subagent_start', input: { expert: 'researcher', task: TASK } },
    ],
  },
  { type: 'tool.result', callId: 'c1', name: 'subagent_start', output: '已派出', isError: false },
  {
    type: 'subagent.report',
    text: REPORT_TEXT,
    subagentId: SUBAGENT_ID,
    status: 'completed',
    expert: 'researcher',
  },
  { type: 'assistant.message', text: '调研员说甲最便宜。', toolCalls: [] },
];

/** 日志 → 帧 → 转录。**中途一点本地状态都不加**，这正是"重开应用"的实际处境。 */
function transcriptFromLog(events: readonly Record<string, unknown>[]): TranscriptState {
  const records = events.map((value, index) => ({ seq: index + 1, value })) as never;
  const journal = createServerJournal({ runId: `replay-${PARENT}` });
  let state = emptyTranscript();
  for (const event of replayEvents(records)) {
    state = applyFrame(state, journal.event(event) as never);
  }
  return state;
}

const SESSION = {
  sessionId: PARENT,
  workspaceId: 'w1',
  phase: 'idle',
  pendingRequests: [],
} as never;

function replay(): SessionReplay {
  return {
    events: 4,
    runs: [
      {
        runId: 'sub-run-1',
        status: 'ok',
        turns: 1,
        warnings: [],
        entries: [{ kind: 'user', seq: 1, text: TASK, attachments: 0 }],
      },
    ],
  } as never;
}

function paint(state: TranscriptState, load: SubagentLogPort['load']): void {
  render(
    <TranscriptPane
      transcript={state}
      session={SESSION}
      subagentLog={{ parentSessionId: PARENT, load }}
    />,
  );
}

function entries(): readonly Element[] {
  return [...document.querySelectorAll('[data-subagent-log]')];
}

function blocksOf(kind: string): readonly Element[] {
  return [...document.querySelectorAll(`[data-row="${kind}"]`)];
}

describe('从日志重开的会话里，子代理还在', () => {
  it('投影出来的转录里有一行子代理，且它是那次报告的终态', () => {
    const rows = transcriptFromLog(HISTORY).rows.filter((row) => row.kind === 'subagent');

    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('completed');
  });

  /**
   * **那一行的标识必须拼得出子代理自己那条会话。**
   *
   * 两段格式各由拥有它的一方给：行标识那一段是投影层拼的（`transcript-subagent.ts`），
   * 会话标识那一段归子代理插件（`childSessionIdOf`）。这里把**两段合起来的结果**钉住
   * ——任何一段改了拼法，入口就会指到一条不存在的会话，而没有一处会报错。
   */
  it('那一行拼出来的是子代理自己的会话标识，不是用户正开着的这一条', () => {
    const [row] = transcriptFromLog(HISTORY).rows.filter((one) => one.kind === 'subagent');

    expect(subagentSessionIdOf(PARENT, row?.id ?? '')).toBe(childSessionIdOf(PARENT, SUBAGENT_ID));
    // 另一半：**父会话没有被当成落点**。拿会话标识去顶替子代理标识时，拿到的正是它。
    expect(subagentSessionIdOf(PARENT, row?.id ?? '')).not.toBe(PARENT);
  });

  it('历史那张卡上也有那个只读入口，且它指着子代理自己那条会话', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    expect(entries()).toHaveLength(1);
    expect(entries()[0]?.getAttribute('data-subagent-log')).toBe(
      childSessionIdOf(PARENT, SUBAGENT_ID),
    );
  });

  /**
   * **报告正文到得了屏幕上。**
   *
   * 变异检验逼出来的一条：把投影里的 `summary` 改成空串时，上面几条**全绿**——入口
   * 照在、标识照样拼得对，而屏幕上那张卡一个字都没有。而"它得出了什么"恰恰是用户
   * 回头查这一趟要读的第一样东西，也是"这份报告可疑"这个判断的全部依据。
   *
   * 断的是那段**日志里真有的结论**在卡片里，不是界面拿它排了几行字。已收尾的卡默认
   * 收起（`defaultOpenOf`），所以先点开——收起时折叠区整个不进 DOM。
   */
  it('展开那张卡读得到日志里那份报告的结论', async () => {
    paint(transcriptFromLog(HISTORY), async () => replay());
    const card = blocksOf('subagent')[0] as Element;

    await userEvent.click(card.querySelector('[data-process-toggle]') as Element);

    expect(card.querySelector('[data-process-content]')?.textContent).toContain(CONCLUSION);
  });

  it('点开之后拉的是那条子代理会话，不是父会话', async () => {
    const load = vi.fn(async () => replay());
    paint(transcriptFromLog(HISTORY), load);

    await userEvent.click(entries()[0] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-subagent-log-overlay]')).not.toBeNull();
    });
    expect(load.mock.calls).toEqual([[childSessionIdOf(PARENT, SUBAGENT_ID)]]);
    expect(load.mock.calls.flat()).not.toContain(PARENT);
  });
});

describe('缺席的东西不许被编出来', () => {
  /**
   * **日志里没有报告，就没有子代理行、也没有入口。**
   *
   * 少了这一条，上面几条可以被一句"看到 `subagent_start` 就补一行子代理"骗过去——
   * 而那正是「投影不得凭空拼接」禁的事。派出去之后**在报告落盘前就被掐掉**的那次，
   * 日志里确实只有工具调用。
   */
  it('日志里只有那次工具调用、没有报告时，一行子代理都不许有', () => {
    const without = HISTORY.filter((event) => event.type !== 'subagent.report');
    const state = transcriptFromLog(without);
    paint(state, async () => replay());

    expect(state.rows.filter((row) => row.kind === 'subagent')).toHaveLength(0);
    expect(entries()).toHaveLength(0);
  });

  /**
   * **标题不是那段报告。**
   *
   * 专家名在日志里有、在线上的 `subagent.report` 里没有，于是历史那张卡编不出名字。
   * 编不出就说类别——而**不是**把报告正文顶上去当标题：那段正文是包裹说明加结论的
   * 全文，卡头会变成一堵墙，且它已经由摘要行与折叠区各摆过一次。
   *
   * 断的是"标题里没有那段正文"，不是"标题是哪个词"——措辞会改，这条判断不会。
   */
  it('编不出名字时标题退回类别，而不是把整段报告顶上去当标题', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    const title = blocksOf('subagent')[0]
      ?.querySelector('[data-process-title]')
      ?.getAttribute('data-process-title');

    expect(title).not.toBeNull();
    expect(title).not.toContain(CONCLUSION);
    expect(title?.length).toBeLessThan(REPORT_TEXT.length);
  });
});

describe('与那张「派出专家」的工具卡怎么共处', () => {
  /**
   * **历史里两块都留着，因为它们说的不是同一件事。**
   *
   * 实时那条链上，工具卡让位是对的：子代理卡带着专家名、任务正文与结论，工具卡上那
   * 两样逐字重复。历史里这句话**反过来**——投影出来的子代理行只带得出终态与报告正文
   * （专家名不在线上契约里，任务与开始时刻只活在 `subagent.started` 上），而"派的是谁、
   * 派去干什么"还留在工具卡的入参里（`assistant.message.toolCalls[].input` 是落盘的）。
   *
   * 照实时那条规矩让位，等于把这次派出唯一说得清来龙去脉的那半块抹掉。
   */
  it('历史里工具卡不让位，两块并存', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    expect(blocksOf('subagent')).toHaveLength(1);
    expect(blocksOf('tool')).toHaveLength(1);
  });

  /**
   * **实时那条链上照旧让位。** 上面那条单独看，可以被一句"永远不让位"满足——
   * 而那会把一次派出重新画成两块，也就是这条规矩当初要修的那个毛病。
   */
  it('实时那条链上（有 `subagent.started`）工具卡照旧让位', () => {
    const frame = (seq: number, event: Record<string, unknown>): never =>
      ({ kind: 'event', v: 1, ts: seq, runId: 'r1', seq, event }) as never;
    const live = [
      {
        type: 'tool.started',
        callId: 'c1',
        kind: 'other',
        name: 'subagent_start',
        input: { expert: 'researcher', task: TASK },
      },
      {
        type: 'subagent.started',
        id: SUBAGENT_ID,
        expert: 'researcher',
        mode: 'one-shot',
        task: TASK,
      },
      { type: 'tool.finished', callId: 'c1', kind: 'other', name: 'subagent_start', status: 'ok' },
    ].reduce((state, event, at) => applyFrame(state, frame(at + 1, event)), emptyTranscript());

    paint(live, async () => replay());

    expect(blocksOf('subagent')).toHaveLength(1);
    expect(blocksOf('tool')).toHaveLength(0);
  });
});
