/**
 * 跨轮次的归约（tasks 3.3 / 3.4，design D4）。
 *
 * **这是本变更最大的技术风险所在，因此这里的断言必须是"跑过几百轮之后"的，
 * 而不是单轮断言换个名字。** 既有的单轮断言（静态区每项只渲染一次、运行收尾时
 * 活跃集合为空）在一次几十条事件的运行上成立得毫无悬念；持续会话会累到几百上千轮，
 * 而"每轮留下点什么在活跃区"这种缺陷，在单轮里一条都测不出来。
 *
 * 于是本文件的判据只有两条，且都以轮数为自变量：
 *
 *  1. 跑完 N 轮之后**活跃集合仍然为空**（工具、文本段、待应答、运行摘要全为空）；
 *  2. 冻结集合的数量**与轮数成正比**，且旧项一个都没被重建（同一个对象引用）。
 */
import { describe, expect, it } from 'vitest';

import { EMPTY_TRANSCRIPT, createLedger } from '@/render/model.js';
import { NOTICE_LIMIT, emptyReplView, reduceRepl, reduceReplAll } from '@/render/session-model.js';
import type { ReplEvent, ReplViewState } from '@/render/session-model.js';
import type { TranscriptLedger } from '@/render/model.js';

const SUMMARY = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 2,
  cacheWriteTokens: 1,
  turns: 1,
  wallMs: 3,
};

/** 一轮完整的事件：用户说一句、模型答一句、调一次工具、收尾。 */
function turnEvents(index: number): readonly ReplEvent[] {
  const callId = `call-${index}`;
  return [
    { kind: 'turn-started', prompt: `第 ${index} 句` },
    { kind: 'text', channel: 'answer', segmentId: `m-${index}`, text: `答 ${index}` },
    { kind: 'tool-started', callId, name: 'write-file', category: 'write', detail: undefined },
    { kind: 'tool-progress', callId, text: '一行\n两行\n' },
    {
      kind: 'tool-finished',
      callId,
      name: 'write-file',
      category: 'write',
      outcome: 'ok',
      durationMs: 4,
      detail: undefined,
    },
    { kind: 'text-end', channel: 'answer', segmentId: `m-${index}` },
    { kind: 'run-finished', outcome: 'ok', summary: SUMMARY, detail: undefined, code: undefined },
    { kind: 'turn-ended' },
  ];
}

function converse(rounds: number): { state: ReplViewState; ledger: TranscriptLedger } {
  const ledger = createLedger();
  let state = emptyReplView(EMPTY_TRANSCRIPT);
  for (let index = 1; index <= rounds; index += 1) {
    state = reduceReplAll(state, turnEvents(index), ledger);
  }
  return { state, ledger };
}

/** 一轮留下几条冻结项：用户那句、答案、工具行、收尾行。 */
const PER_TURN = 4;

describe('跑数百轮之后活跃集合仍然为空（tasks 3.4）', () => {
  const ROUNDS = 300;

  it('三百轮之后，活跃的四样东西一样都不剩', () => {
    const { state } = converse(ROUNDS);

    expect(state.transcript.activeTools).toEqual([]);
    expect(state.transcript.activeSegments).toEqual([]);
    expect(state.transcript.prompt).toBeUndefined();
    // 运行摘要也不许赖在活跃位上：它在这一轮收尾时就该冻进静态区。
    expect(state.transcript.run).toBeUndefined();
    expect(state.running).toBe(false);
  });

  it('冻结集合的数量与轮数成正比，且每一项的 id 都不重复', () => {
    const { state } = converse(ROUNDS);
    const ids = state.transcript.frozen.map((entry) => entry.id);

    expect(state.transcript.frozen).toHaveLength(ROUNDS * PER_TURN);
    expect(new Set(ids).size).toBe(ids.length);
    expect(state.rounds).toBe(ROUNDS);
  });

  it('第 N 项在第 N+1 轮之后仍是同一个对象——旧项一个都没被重建', () => {
    const ledger = createLedger();
    const first = reduceReplAll(emptyReplView(EMPTY_TRANSCRIPT), turnEvents(1), ledger);
    let later = first;
    for (let index = 2; index <= 200; index += 1) {
      later = reduceReplAll(later, turnEvents(index), ledger);
    }

    // 同一个引用 = ink 的 `items` 比对不认为它变了 = 它不会被重渲染。
    expect(later.transcript.frozen[0]).toBe(first.transcript.frozen[0]);
    expect(later.transcript.frozen[PER_TURN - 1]).toBe(first.transcript.frozen[PER_TURN - 1]);
  });

  it('每一轮新增的冻结项数是常数——开销与"这一轮有多少内容"有关，与轮数无关', () => {
    const ledger = createLedger();
    let state = emptyReplView(EMPTY_TRANSCRIPT);
    const growth: number[] = [];
    for (let index = 1; index <= 200; index += 1) {
      const before = state.transcript.frozen.length;
      state = reduceReplAll(state, turnEvents(index), ledger);
      growth.push(state.transcript.frozen.length - before);
    }

    expect(new Set(growth)).toEqual(new Set([PER_TURN]));
  });
});

describe('一轮的两端都进静态区（tasks 3.3）', () => {
  it('用户那句话立刻冻结——不必等这一轮跑完', () => {
    const ledger = createLedger();
    const state = reduceRepl(
      emptyReplView(EMPTY_TRANSCRIPT),
      { kind: 'turn-started', prompt: '我说的这句' },
      ledger,
    );

    expect(state.transcript.frozen).toHaveLength(1);
    expect(state.transcript.frozen[0]?.body).toMatchObject({
      kind: 'turn',
      role: 'prompt',
      text: '我说的这句',
    });
    expect(state.running).toBe(true);
  });

  it('这一轮的结局冻在静态区里，第二轮开始时也抹不掉它', () => {
    const { state } = converse(2);
    const outcomes = state.transcript.frozen.filter(
      (entry) => entry.body.kind === 'turn' && entry.body.role === 'outcome',
    );

    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]?.body).toMatchObject({ kind: 'turn', outcome: 'ok' });
  });

  it('没有收到终态的那一轮也留下一条收尾——否则两轮的内容会连成一片', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [{ kind: 'turn-started', prompt: '起运行就失败的一轮' }, { kind: 'turn-ended' }],
      ledger,
    );
    const last = state.transcript.frozen[state.transcript.frozen.length - 1];

    expect(state.transcript.frozen).toHaveLength(2);
    expect(last?.body).toMatchObject({ kind: 'turn', role: 'outcome', outcome: undefined });
  });

  it('没在跑的时候收到"一轮结束"不产生任何东西——重复收尾不该冻出第二条', () => {
    const ledger = createLedger();
    const state = reduceRepl(emptyReplView(EMPTY_TRANSCRIPT), { kind: 'turn-ended' }, ledger);

    expect(state.transcript.frozen).toEqual([]);
  });
});

/**
 * 通知的归属（tasks 3.2c，design D4 第 4 条）。
 *
 * 实测里最刺眼的一处：一条「端点未回传缓存写入量」的提醒直接糊在对话流里占了八行，
 * 把模型的回答淹没了。它是**瞬时的**——描述的是这次连接的一个属性，不是这场对话
 * 说过的话。因此四件事逐条钉死：**在瞬时区、不写对话历史、不参与冻结、只出现一次**。
 */
describe('通知不进对话流（tasks 3.2c）', () => {
  const FILL_NOTICE: ReplEvent = {
    kind: 'note',
    level: 'warn',
    text: '端点没有回传用量里的 cacheWriteTokens，本次按 0 记账（用量的 filled 已如实标出）。',
    code: 'USAGE_FILLED',
  };

  it('① 它落在瞬时区：状态里找得到它，且带着级别与码', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [{ kind: 'turn-started', prompt: '干活' }, FILL_NOTICE],
      ledger,
    );

    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toMatchObject({ level: 'warn', code: 'USAGE_FILLED' });
    expect(state.notices[0]?.text).toContain('cacheWriteTokens');
  });

  it('② 它不写进对话历史：冻结集合里一条与它相关的都没有', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        { kind: 'turn-started', prompt: '干活' },
        FILL_NOTICE,
        { kind: 'text', channel: 'answer', segmentId: 'm', text: '答' },
        { kind: 'text-end', channel: 'answer', segmentId: 'm' },
        { kind: 'turn-ended' },
      ],
      ledger,
    );
    const kinds = state.transcript.frozen.map((entry) => entry.body.kind);

    // 那一轮该留下的仍然一条不少：用户那句、答案、收尾。通知不在其中。
    expect(kinds).toEqual(['turn', 'text', 'turn']);
    expect(kinds).not.toContain('note');
  });

  it('③ 它不参与冻结：归约前后 frozen 是同一个数组对象，一次冻结都没发生', () => {
    const ledger = createLedger();
    const before = reduceRepl(
      emptyReplView(EMPTY_TRANSCRIPT),
      { kind: 'turn-started', prompt: '干活' },
      ledger,
    );
    const after = reduceRepl(before, FILL_NOTICE, ledger);

    // 同一个引用 = ink 的静态区比对不认为它变了 = 它压根没进静态区。
    expect(after.transcript.frozen).toBe(before.transcript.frozen);
    expect(after.transcript).toBe(before.transcript);
  });

  it('④ 同一条只出现一次：端点每轮都发，界面只说第一遍', () => {
    const ledger = createLedger();
    let state = emptyReplView(EMPTY_TRANSCRIPT);
    for (let index = 1; index <= 5; index += 1) {
      state = reduceReplAll(
        state,
        [{ kind: 'turn-started', prompt: `第 ${index} 句` }, FILL_NOTICE, { kind: 'turn-ended' }],
        ledger,
      );
    }

    // 第一轮说过了，此后四轮一个字都不再重复——一件事说五遍等于没说。
    expect(state.notices).toEqual([]);
    expect(state.transcript.frozen.every((entry) => entry.body.kind !== 'note')).toBe(true);
  });

  it('新一轮开始时瞬时区清空——它说的是此刻，不是历史', () => {
    const ledger = createLedger();
    const first = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [{ kind: 'turn-started', prompt: '一' }, FILL_NOTICE],
      ledger,
    );
    const second = reduceRepl(first, { kind: 'turn-started', prompt: '二' }, ledger);

    expect(first.notices).toHaveLength(1);
    expect(second.notices).toEqual([]);
  });

  it('瞬时区有上限：一轮里冒出十条通知也不会把输入框顶出屏幕', () => {
    const ledger = createLedger();
    const notes: ReplEvent[] = Array.from({ length: 10 }, (_, index) => ({
      kind: 'note',
      level: 'info',
      text: `第 ${index} 条`,
      code: undefined,
    }));
    const state = reduceReplAll(emptyReplView(EMPTY_TRANSCRIPT), notes, ledger);

    expect(state.notices.length).toBeLessThanOrEqual(NOTICE_LIMIT);
    // 留下的是**最近的**：先来的那几条已经过去了。
    expect(state.notices[state.notices.length - 1]?.text).toBe('第 9 条');
  });
});

/**
 * 命令回执与通知是两件事。
 *
 * 回执是**对用户刚刚那个动作的答复**（`/help` 的清单、`/new` 的归档回执），
 * 它与模型的回答处在同一个位置上：用户要能往回翻。通知是端点或链路的一句旁白，
 * 与用户刚做的事无关。把回执也扫进瞬时区，`/help` 的十行清单会在下一句话时消失。
 */
describe('命令回执进对话流，与通知分道（tasks 3.2c）', () => {
  it('回执冻结成一条可回看的记录', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        { kind: 'receipt', level: 'info', text: '可用命令：' },
        { kind: 'receipt', level: 'info', text: '  /help  列出全部命令' },
      ],
      ledger,
    );

    expect(state.transcript.frozen).toHaveLength(2);
    expect(state.notices).toEqual([]);
  });

  it('新一轮开始也抹不掉回执——它在静态区，不在瞬时区', () => {
    const ledger = createLedger();
    let state = reduceRepl(
      emptyReplView(EMPTY_TRANSCRIPT),
      { kind: 'receipt', level: 'info', text: '已归档会话 sess-1' },
      ledger,
    );
    state = reduceRepl(state, { kind: 'turn-started', prompt: '下一句' }, ledger);

    expect(state.transcript.frozen[0]?.body).toMatchObject({
      kind: 'note',
      text: '已归档会话 sess-1',
    });
  });
});

describe('会话级的累计量只留和，不留明细', () => {
  it('用量逐轮相加，四项分列', () => {
    const { state } = converse(5);

    expect(state.usage).toEqual({
      inputTokens: 50,
      outputTokens: 25,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      turns: 5,
      wallMs: 15,
    });
  });

  it('写入次数按成功的写入类调用数，且重复到达的收尾不计第二次', () => {
    const ledger = createLedger();
    const finished: ReplEvent = {
      kind: 'tool-finished',
      callId: 'call-1',
      name: 'write-file',
      category: 'write',
      outcome: 'ok',
      durationMs: 1,
      detail: undefined,
    };
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        {
          kind: 'tool-started',
          callId: 'call-1',
          name: 'write-file',
          category: 'write',
          detail: undefined,
        },
        finished,
        // 续传把同一条收尾又送了一次：写入次数不许涨第二回。
        finished,
      ],
      ledger,
    );

    expect(state.writes).toBe(1);
  });

  it('不同 run 可复用同一 callId，写入去重不跨运行串线', () => {
    const ledger = createLedger();
    const call = (runId: string): readonly ReplEvent[] => [
      { kind: 'run-started', runId, sessionId: 'session' },
      {
        kind: 'tool-started',
        runId,
        callId: 'shared-call',
        name: 'synthetic.write',
        category: 'write',
        detail: undefined,
      },
      {
        kind: 'tool-finished',
        runId,
        callId: 'shared-call',
        name: 'synthetic.write',
        category: 'write',
        outcome: 'ok',
        durationMs: 1,
        detail: undefined,
      },
    ];

    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [...call('run-a'), ...call('run-b')],
      ledger,
    );

    expect(state.writes).toBe(2);
  });

  it('读工具与失败的写入都不算改动——数字要经得起追问', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        {
          kind: 'tool-started',
          callId: 'r',
          name: 'read-file',
          category: 'read',
          detail: undefined,
        },
        {
          kind: 'tool-finished',
          callId: 'r',
          name: 'read-file',
          category: 'read',
          outcome: 'ok',
          durationMs: 1,
          detail: undefined,
        },
        {
          kind: 'tool-started',
          callId: 'w',
          name: 'write-file',
          category: 'write',
          detail: undefined,
        },
        {
          kind: 'tool-finished',
          callId: 'w',
          name: 'write-file',
          category: 'write',
          outcome: 'error',
          durationMs: 1,
          detail: undefined,
        },
      ],
      ledger,
    );

    expect(state.writes).toBe(0);
  });

  it('五轮之后写入次数等于五——它随轮数长，而活跃集合不长', () => {
    const { state } = converse(5);

    expect(state.writes).toBe(5);
  });
});

describe('最近一条被折叠的输出', () => {
  it('记的是最后那一条，展开面板因此不必回扫静态区', () => {
    const { state } = converse(3);

    expect(state.lastCollapsed).toMatchObject({ callId: 'call-3', outputLines: 2 });
  });

  it('没有可折叠的东西时它就是缺省——不该指着一条只有一行输出的调用', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        {
          kind: 'tool-started',
          callId: 'c',
          name: 'read-file',
          category: 'read',
          detail: undefined,
        },
        {
          kind: 'tool-finished',
          callId: 'c',
          name: 'read-file',
          category: 'read',
          outcome: 'ok',
          durationMs: 1,
          detail: undefined,
        },
      ],
      ledger,
    );

    expect(state.lastCollapsed).toBeUndefined();
  });

  it('长产出摘录占 Ctrl+O，并清掉上一件工具折叠', () => {
    const ledger = createLedger();
    const withTool = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        { kind: 'tool-started', callId: 'c', name: 'bash', category: 'exec', detail: undefined },
        { kind: 'tool-progress', callId: 'c', text: '甲\n乙\n' },
        {
          kind: 'tool-finished',
          callId: 'c',
          name: 'bash',
          category: 'exec',
          outcome: 'ok',
          durationMs: 1,
          detail: undefined,
        },
      ],
      ledger,
    );
    const state = reduceRepl(
      withTool,
      {
        kind: 'artifact-published',
        id: 'a1',
        name: 'page.html',
        category: 'document',
        bytes: 100,
        labels: [],
        excerpt: '一\n二\n三\n四\n五',
      },
      ledger,
    );

    expect(state.lastArtifact).toMatchObject({ id: 'a1', name: 'page.html' });
    expect(state.lastCollapsed).toBeUndefined();
  });
});

describe('批内合并进度，但不跨轮次合并', () => {
  it('同 callId 的并行 run 各自合并自己的进度', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        {
          kind: 'tool-started',
          runId: 'run-a',
          callId: 'c',
          name: 'a',
          category: 'exec',
          detail: undefined,
        },
        {
          kind: 'tool-started',
          runId: 'run-b',
          callId: 'c',
          name: 'b',
          category: 'exec',
          detail: undefined,
        },
        { kind: 'tool-progress', runId: 'run-a', callId: 'c', text: '甲\n' },
        { kind: 'tool-progress', runId: 'run-b', callId: 'c', text: '乙\n' },
      ],
      ledger,
    );

    expect(state.transcript.activeTools.map((tool) => [tool.runId, tool.outputLines])).toEqual([
      ['run-a', 1],
      ['run-b', 1],
    ]);
  });

  it('同一次调用的相邻进度合成一条，归约只走一遍', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        { kind: 'tool-started', callId: 'c', name: 'bash', category: 'exec', detail: undefined },
        { kind: 'tool-progress', callId: 'c', text: '一\n' },
        { kind: 'tool-progress', callId: 'c', text: '二\n' },
      ],
      ledger,
    );

    expect(state.transcript.activeTools[0]?.outputLines).toBe(2);
  });

  it('中间夹着轮次事件时不跨过去合并——顺序语义原样保留', () => {
    const ledger = createLedger();
    const state = reduceReplAll(
      emptyReplView(EMPTY_TRANSCRIPT),
      [
        { kind: 'turn-started', prompt: '一' },
        { kind: 'tool-started', callId: 'c', name: 'bash', category: 'exec', detail: undefined },
        { kind: 'tool-progress', callId: 'c', text: '甲\n' },
        { kind: 'turn-ended' },
        { kind: 'turn-started', prompt: '二' },
        { kind: 'tool-progress', callId: 'c', text: '乙\n' },
      ],
      ledger,
    );
    const ids = state.transcript.frozen.map((entry) => entry.id);

    // 四条：两句话、一条收尾、以及被终态兜底冻掉的工具行都不该少。
    expect(new Set(ids).size).toBe(ids.length);
    expect(state.rounds).toBe(2);
  });
});
