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
import type { SessionReplay } from '@topos/core/observability';
import { createServerJournal } from '@topos/core/protocol';
import { childSessionIdOf } from '@topos/plugin-subagent/session-id';

import type { SubagentLogPort } from '@/features/conversation/model/transcript/subagent-log.js';
import { subagentSessionIdOf } from '@/features/conversation/model/transcript/subagent-log.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { expertIdentityOf } from '@/shared/lib/agent-identity.js';

afterEach(cleanup);

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const SUBAGENT_ID = 'e3c80b25-52c0-49c6-a55b-45bd7c0750b9';
const TASK = '调研竞品定价';
const CONCLUSION = '三家里最便宜的是甲。';

/** 两位**都是预制专家**：称呼由 `agent-identity.ts` 那张镜像表给，用例自己不写中文词。 */
const EXPERT = 'researcher';
const SECOND_EXPERT = 'reviewer';
const SECOND_SUBAGENT_ID = 'a1b2c3d4-0000-4a5b-9d3c-6a0e1b2c3d4e';

/** 落盘的是**进模型上下文的全文**：包裹说明 + 结论（`renderSubagentReport` 的产物）。 */
const REPORT_TEXT = [
  `子代理 #${SUBAGENT_ID} 已完成，以下是它的报告（只有结论，它的中间过程不在这里）：`,
  CONCLUSION,
].join('\n');

/**
 * **同一段历史，但那次子代理没跑完。**
 *
 * 失败与被中断的报告按定义可能连结论都没有（插件那侧真跑一次录下来的就是
 * `{ status: 'failed', summary: '' }`），包裹说明里因此还多一段原因。造它是为了让
 * "终态原样搬运"与"写死一个 `completed`"这两种实现在用例眼里不再一样。
 */
const FAILED_REPORT_TEXT = `子代理 #${SUBAGENT_ID} 失败（原因：轮数预算耗尽），以下是它的报告（只有结论，它的中间过程不在这里）：`;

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
    toolCalls: [{ callId: 'c1', name: 'subagent_start', input: { expert: EXPERT, task: TASK } }],
  },
  { type: 'tool.result', callId: 'c1', name: 'subagent_start', output: '已派出', isError: false },
  {
    type: 'subagent.report',
    text: REPORT_TEXT,
    subagentId: SUBAGENT_ID,
    status: 'completed',
    expert: EXPERT,
  },
  { type: 'assistant.message', text: '调研员说甲最便宜。', toolCalls: [] },
];

/** 同一段历史，只把那条报告换成没跑完的那一份。 */
const FAILED_HISTORY: readonly Record<string, unknown>[] = HISTORY.map((event) =>
  event.type === 'subagent.report'
    ? { ...event, text: FAILED_REPORT_TEXT, status: 'failed' }
    : event,
);

/**
 * **协议次版本 24 之前落盘的那一份**：报告上真的没有 `expert` 这个键。
 *
 * 造的是"键不存在"而不是"写了个 `undefined`"——盘上那份老日志正是前者，而这一整组
 * 用例问的就是缺席时会不会被编出一个名字来。
 */
const LEGACY_HISTORY: readonly Record<string, unknown>[] = HISTORY.map((event) =>
  event.type === 'subagent.report'
    ? Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'expert'))
    : event,
);

/** **同一条历史里派过两位专家**：D7 当初记下的那条代价的原样复现。 */
const TWO_EXPERTS: readonly Record<string, unknown>[] = [
  ...HISTORY,
  {
    type: 'subagent.report',
    text: `子代理 #${SECOND_SUBAGENT_ID} 已完成，以下是它的报告（只有结论，它的中间过程不在这里）：\n口径可以对上。`,
    subagentId: SECOND_SUBAGENT_ID,
    status: 'completed',
    expert: SECOND_EXPERT,
  },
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
   * **没跑完的那次，卡上就得是没跑完。**
   *
   * 变异检验逼出来的一条：夹具只有 `completed` 的时候，把 `replay.ts` 里的 `status`
   * 换成写死的 `'completed'`，这一整份用例连同 core 那一份**一条都不红**。而后果很
   * 具体——一次失败的历史子代理在卡上显示成已完成，而 `subagent.status` 那条 agent
   * 事件不落盘，屏幕上没有第二处说得出真相。
   *
   * 断的是行上那个状态值，不是界面把它翻成了哪个词（那归 `process-names.ts`）。
   */
  it('没跑完的那次，走完整条链之后卡上仍然是没跑完', () => {
    paint(transcriptFromLog(FAILED_HISTORY), async () => replay());

    expect(blocksOf('subagent')[0]?.getAttribute('data-status')).toBe('failed');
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
   * 历史那张卡的标题该说"派的是谁"（协议次版本 24 之后它说得出了，见下一组），
   * 而**不是**把报告正文顶上去：那段正文是包裹说明加结论的全文，卡头会变成一堵墙，
   * 且它已经由折叠区摆过一次。
   *
   * 断的是"标题里没有那段正文、也没有那串标识"，不是"标题是哪个词"——措辞会改，
   * 这条判断不会。
   */
  it('标题不是那段报告，也不是那串子代理标识', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    const title = blocksOf('subagent')[0]
      ?.querySelector('[data-process-title]')
      ?.getAttribute('data-process-title');

    expect(title).not.toBeNull();
    expect(title).not.toContain(CONCLUSION);
    expect(title?.length).toBeLessThan(REPORT_TEXT.length);
    /*
     * **这一条才是有区分力的那半。** 上面两条单独看，一个"退路取 `preview` 的首行"
     * 的实现全过——而那正是把子代理标识顶到卡头上的那种实现（首行就是包裹说明）。
     */
    expect(title).not.toContain(SUBAGENT_ID);
  });
});

/**
 * **重开应用之后，那张卡说得出派的是谁。**
 *
 * 这一整组守的是协议次版本 24 那次增补的**全链**：线上的 `subagent.report` 开了
 * `expert` 的格子 → `core/session/replay.ts` 从日志里照搬 → `transcript-subagent.ts`
 * 的报告分支把它并进那一行的 `name` → `agent-identity.ts` 把标识换成给人看的称呼。
 * 链上任何一环没接，历史那张卡就退回类别词，而没有一处会报错。
 *
 * 它消掉的是 `topos-subagent-dispatch-review` D7 当初明写的代价：一条历史里派过
 * 两位专家时，两张卡只能靠报告正文区分，不靠名字。
 */
describe('历史那张卡说得出派的是谁', () => {
  /**
   * **不是把 slug 裸抛给用户。**
   *
   * 断言取的是 `expertIdentityOf` 交出来的称呼（那张表本身由
   * `agent-identity.test.ts` 逐字咬着资产里的 `profession`），因此这里不写死任何
   * 中文词；同时钉住反向——屏幕上那个标题**不许是** `researcher` 这个内部标识
   * （`rules/user-facing-copy.md`）。少了后一半，一个把 `expert` 直接当标题的实现全绿。
   */
  it('标题是那位专家给人看的称呼，不是 `researcher` 这个内部标识', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    const title = blocksOf('subagent')[0]
      ?.querySelector('[data-process-title]')
      ?.getAttribute('data-process-title');

    expect(title).toBe(expertIdentityOf(EXPERT).label);
    expect(title).not.toBe(EXPERT);
  });

  /**
   * **一条历史里派过两位专家时，两张卡分得出谁是谁。**
   *
   * 这正是 D7 记下的那条代价的原样复现。只有一份夹具的时候，一个把专家名写死的实现
   * （或者干脆两张卡共用同一行）看不出区别。
   */
  it('派过两位专家的历史里，两张卡各是各的称呼', () => {
    const title = (block: Element | undefined): string | null | undefined =>
      block?.querySelector('[data-process-title]')?.getAttribute('data-process-title');
    paint(transcriptFromLog(TWO_EXPERTS), async () => replay());

    const blocks = blocksOf('subagent');

    expect(blocks).toHaveLength(2);
    expect([title(blocks[0]), title(blocks[1])]).toEqual([
      expertIdentityOf(EXPERT).label,
      expertIdentityOf(SECOND_EXPERT).label,
    ]);
  });

  /**
   * **老日志里没有专家名，就一个字都不编。**
   *
   * 次版本 24 之前落盘的报告没有这个字段，派子代理时本来也可以不点专家。那时标题退到
   * 类别词——那是既有的降级路径，不是一个编出来的名字。断的是"它不是那两样具体的东西"
   * （标识、报告正文），不是"它是哪个词"。
   *
   * 少了这一条，一个 `expert ?? '课题研究员'` 或 `expert ?? subagentId` 的实现全绿。
   */
  it('日志里没有专家名时不编一个——标题既不是标识，也不是那段报告', () => {
    paint(transcriptFromLog(LEGACY_HISTORY), async () => replay());

    const block = blocksOf('subagent')[0];
    const title = block?.querySelector('[data-process-title]')?.getAttribute('data-process-title');

    expect(block).not.toBeUndefined();
    expect(title).not.toBe('');
    expect(title).not.toContain(SUBAGENT_ID);
    expect(title).not.toContain(CONCLUSION);
    // **它也不是那位专家的称呼**：日志里没有这句话，编出来的会被用户读成事实。
    expect(title).not.toBe(expertIdentityOf(EXPERT).label);
  });
});

/**
 * **历史那张卡上不许常驻一串子代理标识。**
 *
 * 子代理标识按协议是不透明串，`process-names.ts` 那条裁决把"别把它摆给用户看"写死过
 * 一次（同款实测过两次）。同一个提交按这条理由把 `preview` 从标题里拿掉了，摘要行却
 * 让它原样进来：历史行的 `preview` 是报告全文，首行正是那句包裹说明，71 个字符，
 * 而 `SUMMARY_LIMIT` 是 80——一个字都截不掉。标题此时已退到类别词、标签又被
 * `tag === title` 吞掉，于是那张卡上就只剩「子代理」和一串标识。
 *
 * 落点是"历史行不摆摘要行"（`ProcessCard.tsx` 的 `processSummary`），判据与 D8 那道
 * 让位闸同一个：`workTitle` 只由 `subagent.started` 写下。正文一个字不丢——它照旧在
 * 折叠区里，用户点开读到的是模型当初看到的那段原文。
 *
 * **实时那条链照旧摆摘要**由 `subagent-dispatch-single-block.test.tsx` 守着（跑着时
 * 摆任务、收场后摆结论首行）。少了那一份，这两条可以被一句"子代理永远不摆摘要"满足。
 */
describe('收起的历史卡片上，屏幕上没有那串标识', () => {
  it('那张卡整个收起时，一个子代理标识都读不到', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    expect(blocksOf('subagent')[0]?.textContent ?? '').not.toContain(SUBAGENT_ID);
  });

  /**
   * 上一条的落点：**摘要行那一格根本不摆**。
   *
   * 只断"读不到标识"的话，一个把包裹说明截短、恰好把标识截掉的实现也能过——而那是
   * 在解析包裹的格式（D7 明确否掉的那条路），换个包裹措辞它就又漏出来了。
   */
  it('历史行不摆摘要行——摆了就是把报告全文的首行原样搬上屏幕', () => {
    paint(transcriptFromLog(HISTORY), async () => replay());

    expect(blocksOf('subagent')[0]?.querySelector('[data-process-summary]')).toBeNull();
  });

  /**
   * **正文一个字都没丢。** 撤掉摘要行不是把内容删了，是把它挪回"用户主动点开"那一侧。
   * 少了这一条，一个把 `preview` 整个丢掉的实现同样能让上面两条变绿。
   */
  it('点开之后，日志里那段报告全文照旧读得到', async () => {
    paint(transcriptFromLog(HISTORY), async () => replay());
    const card = blocksOf('subagent')[0] as Element;

    await userEvent.click(card.querySelector('[data-process-toggle]') as Element);

    expect(card.querySelector('[data-process-content]')?.textContent).toContain(REPORT_TEXT);
  });
});

describe('与那张「派出专家」的工具卡怎么共处', () => {
  /**
   * **历史里两块都留着，因为它们说的不是同一件事。**
   *
   * 实时那条链上，工具卡让位是对的：子代理卡带着专家名、任务正文与结论，工具卡上那
   * 两样逐字重复。历史里这句话**只成立一半**——协议次版本 24 之后，投影出来的子代理行
   * 带得出终态、**专家名**与报告正文，但**任务说明与开始时刻仍只活在
   * `subagent.started` 上**，而它们还留在工具卡的入参里
   * （`assistant.message.toolCalls[].input` 是落盘的）。
   *
   * 照实时那条规矩让位，抹掉的于是从"派的是谁、派去干什么"收窄成"派去干什么"——
   * 但那仍然是这次派出唯一说得清目的的那半块，D8 因此原样成立、闸也一个字不动。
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
      ({ kind: 'event', v: 2, ts: seq, runId: 'r1', seq, event }) as never;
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
