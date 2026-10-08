/**
 * 视图归约（tasks 3.1 Red / 3.2 Green，design D2.5 纪律①④、D3）。
 *
 * 三件事在这里被钉死，缺任何一件长会话都会垮：
 *
 *  1. **按 `callId` 分组**：交错的并发事件必须各更新各的行，而不是顺序追加。
 *  2. **冻结判据**：什么时候一段内容不再变，因而可以移出活跃区。
 *  3. **活跃区规模与会话长度无关**：这是"几百轮之后仍然不重排历史"的可测形式。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_TRANSCRIPT,
  PROGRESS_LIMIT,
  compactProgress,
  createLedger,
  orderedActiveTools,
  progressText,
  reduceAll,
} from '@/render/model.js';
import { markReplayRunFinished } from '@/render/types.js';
import type { ActiveTool, PromptOutcome, ToolCategory, ViewEvent } from '@/render/types.js';

/** 活跃行上实际显示的那一行（已完成的行 + 尚未换行的残段合成一个结果）。 */
function shownProgress(tool: ActiveTool | undefined): string | undefined {
  return tool === undefined
    ? undefined
    : progressText({ line: tool.progress, tail: tool.progressTail });
}

function toolStarted(callId: string, name: string, category: ToolCategory = 'exec'): ViewEvent {
  return { kind: 'tool-started', callId, name, category, detail: undefined };
}

function toolFinished(callId: string, durationMs: number): ViewEvent {
  return {
    kind: 'tool-finished',
    callId,
    name: callId,
    category: 'exec',
    outcome: 'ok',
    durationMs,
    detail: undefined,
  };
}

function text(segmentId: string | undefined, body: string): ViewEvent {
  return { kind: 'text', channel: 'answer', segmentId, text: body };
}

function textEnd(segmentId?: string): ViewEvent {
  return { kind: 'text-end', channel: 'answer', segmentId };
}

function progress(callId: string, body: string): ViewEvent {
  return { kind: 'tool-progress', callId, text: body };
}

const SUMMARY = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 5,
};

/** 异常收场：协议豁免了这条路径上的结束信号，冻结只能靠终态。 */
const RUN_ERROR: ViewEvent = {
  kind: 'run-finished',
  outcome: 'error',
  summary: SUMMARY,
  detail: '端点不可达',
  code: undefined,
};

const RUN_OK: ViewEvent = {
  kind: 'run-finished',
  outcome: 'ok',
  summary: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 5,
  },
  detail: undefined,
  code: undefined,
};

function run(events: readonly ViewEvent[]): ReturnType<typeof reduceAll> {
  return reduceAll(EMPTY_TRANSCRIPT, events, createLedger());
}

describe('并发工具按调用标识分组（tasks 3.1）', () => {
  it('run-finished 只取消对应 run 的工具，不影响同 callId 的并行 run', () => {
    const state = run([
      { kind: 'run-started', runId: 'run-a', sessionId: 'session' },
      {
        kind: 'tool-started',
        runId: 'run-a',
        callId: 'shared-call',
        name: 'A',
        category: 'exec',
        detail: undefined,
      },
      {
        kind: 'tool-started',
        runId: 'run-b',
        callId: 'shared-call',
        name: 'B',
        category: 'exec',
        detail: undefined,
      },
      { ...RUN_OK, runId: 'run-a' },
    ]);

    expect(state.activeTools).toMatchObject([{ runId: 'run-b', callId: 'shared-call' }]);
    expect(
      state.frozen.filter((entry) => entry.body.kind === 'tool').map((entry) => entry.body),
    ).toMatchObject([{ runId: 'run-a', callId: 'shared-call', outcome: 'cancelled' }]);
  });

  it('replay 全局收场取消所有实际 run 的活跃工具', () => {
    const state = run([
      {
        kind: 'tool-started',
        runId: 'run-a',
        callId: 'call-a',
        name: 'A',
        category: 'exec',
        detail: undefined,
      },
      {
        kind: 'tool-started',
        runId: 'run-b',
        callId: 'call-b',
        name: 'B',
        category: 'exec',
        detail: undefined,
      },
      markReplayRunFinished({ ...RUN_OK }),
    ]);

    expect(state.activeTools).toEqual([]);
    expect(state.frozen.filter((entry) => entry.body.kind === 'tool')).toHaveLength(2);
  });

  it('已结算调用的迟到展示回执不再进入 ledger', () => {
    const ledger = createLedger();
    const finished = reduceAll(
      EMPTY_TRANSCRIPT,
      [
        { kind: 'run-started', runId: 'run-a', sessionId: 'session' },
        toolStarted('shared-call', 'synthetic.tool'),
        toolFinished('shared-call', 1),
      ],
      ledger,
    );

    reduceAll(
      finished,
      [
        {
          kind: 'tool-presentation',
          runId: 'run-a',
          callId: 'shared-call',
          identity: { title: 'Too late', tone: 'neutral', icon: 'spark' },
        },
      ],
      ledger,
    );

    expect(ledger.toolPresentations.size).toBe(0);
  });

  it('运行收尾清理本运行的孤儿展示快照，不影响另一运行', () => {
    const ledger = createLedger();
    const before = reduceAll(
      EMPTY_TRANSCRIPT,
      [
        { kind: 'run-started', runId: 'run-a', sessionId: 'session' },
        {
          kind: 'tool-presentation',
          runId: 'run-a',
          callId: 'orphan-a',
          identity: { title: 'Run A', tone: 'neutral', icon: 'spark' },
        },
        {
          kind: 'tool-presentation',
          runId: 'run-b',
          callId: 'orphan-b',
          identity: { title: 'Run B', tone: 'neutral', icon: 'spark' },
        },
      ],
      ledger,
    );

    reduceAll(before, [RUN_OK], ledger);

    expect(
      [...ledger.toolPresentations.values()].map((presentation) => presentation.identity.title),
    ).toEqual(['Run B']);
  });

  it('按 runId 与 callId 应用闭合展示身份，另一运行的同名调用不被改写', () => {
    const state = run([
      { kind: 'run-started', runId: 'run-a', sessionId: 'session' },
      toolStarted('shared-call', 'synthetic.tool'),
      {
        kind: 'tool-presentation',
        runId: 'run-b',
        callId: 'shared-call',
        identity: { title: 'Wrong run', tone: 'neutral', icon: 'spark' },
      },
      {
        kind: 'tool-presentation',
        runId: 'run-a',
        callId: 'shared-call',
        identity: { title: 'Synthetic title', tone: 'neutral', icon: 'spark' },
      },
    ]);

    expect(state.activeTools).toMatchObject([
      { runId: 'run-a', callId: 'shared-call', name: 'Synthetic title' },
    ]);
  });

  it('两个工具交错开始时，活跃区是两行而不是四行', () => {
    const state = run([toolStarted('call-a', 'pnpm test'), toolStarted('call-b', 'grep confine')]);

    expect(orderedActiveTools(state).map((tool) => tool.callId)).toEqual(['call-a', 'call-b']);
  });

  it('同一个 callId 的重复开始事件更新原行，不追加新行', () => {
    const state = run([
      toolStarted('call-a', 'pnpm test'),
      toolStarted('call-b', 'grep confine'),
      // 续传把 started 补发回来：行数必须不变。
      toolStarted('call-a', 'pnpm test -w'),
    ]);

    expect(orderedActiveTools(state).map((tool) => [tool.callId, tool.name])).toEqual([
      ['call-a', 'pnpm test -w'],
      ['call-b', 'grep confine'],
    ]);
  });

  it('B 先结束时只有 B 离开活跃区，A 原地不动且顺序不变', () => {
    const state = run([
      toolStarted('call-a', 'pnpm test'),
      toolStarted('call-b', 'grep confine'),
      toolFinished('call-b', 45),
    ]);

    expect(orderedActiveTools(state).map((tool) => tool.callId)).toEqual(['call-a']);
    expect(state.frozen.map((entry) => entry.body.kind === 'tool' && entry.body.callId)).toEqual([
      'call-b',
    ]);
  });

  it('活跃行的顺序按进入活跃集合的先后，与结束事件的到达顺序无关', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      toolStarted('call-b', 'b'),
      toolStarted('call-c', 'c'),
      toolFinished('call-b', 1),
    ]);

    // B 走后 A、C 的相对次序不能被"重新排一遍"打乱——否则界面看起来像在闪。
    expect(orderedActiveTools(state).map((tool) => tool.callId)).toEqual(['call-a', 'call-c']);
  });

  it('每个工具的结局各归各的行：一成一败不会互相覆盖', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      toolStarted('call-b', 'b'),
      {
        kind: 'tool-finished',
        callId: 'call-a',
        name: 'a',
        category: 'exec',
        outcome: 'error',
        durationMs: 3,
        detail: '退出码 1',
      },
      toolFinished('call-b', 7),
    ]);

    expect(
      state.frozen.map((entry) =>
        entry.body.kind === 'tool' ? [entry.body.callId, entry.body.outcome] : undefined,
      ),
    ).toEqual([
      ['call-a', 'error'],
      ['call-b', 'ok'],
    ]);
  });
});

describe('冻结判据（design D2.5 纪律①）', () => {
  it('tool-finished 即冻结：那一行离开活跃区，进入静态区', () => {
    const state = run([toolStarted('call-a', 'a'), toolFinished('call-a', 12)]);

    expect(state.activeTools).toEqual([]);
    expect(state.frozen).toHaveLength(1);
  });

  it('显式结束信号即冻结：不必等下一段、也不必等别的事件', () => {
    // 这是判据本身：一段话说完了就冻，哪怕后面再也没有第二段。
    const state = run([text('m-1', '就这一段。'), textEnd()]);

    expect(state.activeSegments).toEqual([]);
    expect(state.frozen.map((entry) => entry.body.kind === 'text' && entry.body.text)).toEqual([
      '就这一段。',
    ]);
  });

  it('结束信号不带标识时照样冻结——定位靠通道，标识只是归档线索', () => {
    const state = run([
      { kind: 'text', channel: 'reasoning', segmentId: undefined, text: '想了想' },
      { kind: 'text-end', channel: 'reasoning', segmentId: undefined },
    ]);

    expect(state.activeSegments).toEqual([]);
    expect(state.frozen).toHaveLength(1);
  });

  it('结束信号只作用于自己那一路：另一个通道的段原封不动', () => {
    const state = run([
      { kind: 'text', channel: 'answer', segmentId: 'a', text: '答案' },
      { kind: 'text', channel: 'reasoning', segmentId: 'r', text: '思考' },
      { kind: 'text-end', channel: 'reasoning', segmentId: 'r' },
    ]);

    expect(state.activeSegments.map((segment) => segment.channel)).toEqual(['answer']);
  });

  it('异常路径没有结束信号：运行终态兜底冲刷，段不会永远活跃', () => {
    // 协议豁免了异常路径（请求失败、被中止）不发结束信号，由终态兜底。
    const state = run([text('m-1', '半句话'), RUN_ERROR]);

    expect(state.activeSegments).toEqual([]);
    expect(state.frozen.map((entry) => entry.body.kind === 'text' && entry.body.text)).toEqual([
      '半句话',
    ]);
  });

  it('已结束的段不会被终态再冻一次——终态兜底不产出第二条', () => {
    const state = run([text('m-1', '说完了'), textEnd(), RUN_ERROR]);

    expect(state.frozen.filter((entry) => entry.body.kind === 'text')).toHaveLength(1);
  });

  it('对端违反不变量（没发结束信号就换了标识）时冻旧段，绝不把两段话拼成一段', () => {
    const state = run([text('m-1', '第一句'), text('m-1', '接着说'), text('m-2', '新消息')]);

    expect(state.frozen.map((entry) => entry.body.kind === 'text' && entry.body.text)).toEqual([
      '第一句接着说',
    ]);
    expect(state.activeSegments.map((segment) => segment.text)).toEqual(['新消息']);
  });

  it('同一 segmentId 的增量就地拼接，不会产出两段', () => {
    const state = run([text('m-1', '一'), text('m-1', '二'), text('m-1', '三')]);

    expect(state.frozen).toEqual([]);
    expect(state.activeSegments.map((segment) => segment.text)).toEqual(['一二三']);
  });

  it('协议没给 messageId 的匿名段，在工具开始时冻结——否则它永远赖在活跃区', () => {
    const state = run([text(undefined, '匿名的一段'), toolStarted('call-a', 'a')]);

    expect(state.activeSegments).toEqual([]);
    expect(state.frozen.map((entry) => entry.body.kind === 'text' && entry.body.text)).toEqual([
      '匿名的一段',
    ]);
  });

  it('运行收尾时活跃区必须清空，在飞的工具按 cancelled 冻结', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      toolStarted('call-b', 'b'),
      text('m-1', '半句话'),
      RUN_OK,
    ]);

    expect(state.activeTools).toEqual([]);
    expect(state.activeSegments).toEqual([]);
    expect(
      state.frozen
        .filter((entry) => entry.body.kind === 'tool')
        .map((entry) => (entry.body.kind === 'tool' ? entry.body.outcome : undefined)),
    ).toEqual(['cancelled', 'cancelled']);
  });

  it('通知一到就冻结：它描述已发生的事实，不会被后续事件改写', () => {
    const state = run([{ kind: 'note', level: 'warn', text: '端点降级', code: 'topos.x' }]);

    expect(state.frozen).toEqual([
      { id: 'note-1', body: { kind: 'note', level: 'warn', text: '端点降级', code: 'topos.x' } },
    ]);
  });

  it('空文本段不产出空行', () => {
    const state = run([text('m-1', ''), text('m-2', '正文')]);

    expect(state.frozen).toEqual([]);
  });

  it('冻结项的 id 唯一且不复用——续传时长度会回退，靠长度做 key 会撞', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      toolFinished('call-a', 1),
      { kind: 'note', level: 'info', text: '一', code: undefined },
      { kind: 'note', level: 'info', text: '二', code: undefined },
    ]);

    const ids = state.frozen.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('工具进度（协议增补 tool.progress）', () => {
  it('进度落到对应的活跃行上，而不是新起一行', () => {
    const state = run([toolStarted('call-a', 'pnpm test'), progress('call-a', '12 passed\n')]);

    expect(orderedActiveTools(state).map((tool) => [tool.callId, shownProgress(tool)])).toEqual([
      ['call-a', '12 passed'],
    ]);
  });

  it('并发工具的进度各归各行，不会串到另一行上', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      toolStarted('call-b', 'b'),
      progress('call-a', '来自 A\n'),
      progress('call-b', '来自 B\n'),
    ]);

    expect(orderedActiveTools(state).map(shownProgress)).toEqual(['来自 A', '来自 B']);
  });

  it('只留最近一行：活跃区不随命令输出一起长大（纪律④）', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      progress('call-a', '第一行\n第二行\n'),
      progress('call-a', '第三行\n'),
    ]);

    expect(shownProgress(orderedActiveTools(state)[0])).toBe('第三行');
  });

  it('超长的一行从尾部截断——进度的信息量在末尾', () => {
    const tail = 'END';
    const state = run([
      toolStarted('call-a', 'a'),
      progress('call-a', `${'x'.repeat(500)}${tail}`),
    ]);
    const shown = shownProgress(orderedActiveTools(state)[0]) ?? '';

    expect(shown).toHaveLength(PROGRESS_LIMIT);
    expect(shown.endsWith(tail)).toBe(true);
  });

  it('结束之后到达的进度被丢弃：静态区里的那一行改不得', () => {
    const before = run([toolStarted('call-a', 'a'), toolFinished('call-a', 3)]);
    const after = reduceAll(before, [progress('call-a', '迟到的输出')], createLedger());

    expect(after).toBe(before);
  });

  it('没见过 started 的调用（续传中途接上）不会因为一条进度就凭空多出一行', () => {
    const state = run([progress('call-x', '来路不明')]);

    expect(state.activeTools).toEqual([]);
  });

  it('进度不参与成败判定：发过进度的调用仍按结束事件的结局冻结', () => {
    const state = run([
      toolStarted('call-a', 'a'),
      progress('call-a', 'error: 这只是输出里的字样\n'),
      toolFinished('call-a', 5),
    ]);

    expect(
      state.frozen.map((entry) => (entry.body.kind === 'tool' ? entry.body.outcome : undefined)),
    ).toEqual(['ok']);
  });
});

describe('渲染侧节流：批内合并相邻进度（协议层不做节流）', () => {
  it('一个窗口里的上千条进度合并成一条，归约只跑一次', () => {
    const batch: ViewEvent[] = [];
    for (let i = 0; i < 1_000; i += 1) {
      batch.push(progress('call-a', `第 ${i} 行\n`));
    }

    expect(compactProgress(batch)).toHaveLength(1);
  });

  it('合并的是提交次数不是内容：合并后的文本是各段的拼接', () => {
    const merged = compactProgress([progress('call-a', '一'), progress('call-a', '二')]);

    expect(merged).toEqual([progress('call-a', '一二')]);
  });

  it('不同调用的进度不互相合并', () => {
    const merged = compactProgress([progress('call-a', '一'), progress('call-b', '二')]);

    expect(merged).toHaveLength(2);
  });

  it('同 callId 的不同 run 进度不互相合并', () => {
    const merged = compactProgress([
      { kind: 'tool-progress', runId: 'run-a', callId: 'shared-call', text: '甲' },
      { kind: 'tool-progress', runId: 'run-b', callId: 'shared-call', text: '乙' },
    ]);

    expect(merged).toHaveLength(2);
  });

  it('中间隔着别的事件时不跨过去合并——顺序语义原样保留', () => {
    const merged = compactProgress([
      progress('call-a', '一'),
      toolFinished('call-a', 1),
      progress('call-a', '二'),
    ]);

    expect(merged.map((event) => event.kind)).toEqual([
      'tool-progress',
      'tool-finished',
      'tool-progress',
    ]);
  });

  it('合并后的最终状态与逐条归约完全一致', () => {
    const events = [
      toolStarted('call-a', 'a'),
      progress('call-a', '一\n'),
      progress('call-a', '二\n'),
    ];
    const oneByOne = events.reduce(
      (state, event) => reduceAll(state, [event], createLedger()),
      EMPTY_TRANSCRIPT,
    );

    expect(shownProgress(run(events).activeTools[0])).toBe(shownProgress(oneByOne.activeTools[0]));
  });
});

describe('应答面板（tasks 第 4 节）', () => {
  const PROMPT: ViewEvent = {
    kind: 'prompt-opened',
    prompt: {
      id: 'req-1',
      body: {
        kind: 'approval',
        boundary: {
          kind: 'path-outside',
          subject: '/etc/hosts',
          detail: '/ws',
          access: 'write',
          enforcedBy: 'policy',
        },
        toolName: 'Bash',
        callId: 'call-a',
      },
    },
  };

  function closed(outcome: PromptOutcome): ViewEvent {
    return { kind: 'prompt-closed', id: 'req-1', outcome, detail: undefined };
  }

  it('待应答的请求进活跃区，不进静态区——它还没有结局', () => {
    const state = run([PROMPT]);

    expect(state.prompt?.id).toBe('req-1');
    expect(state.frozen).toEqual([]);
  });

  it('有了结局就冻结，且结局与请求内容一起留着供回看', () => {
    const state = run([PROMPT, closed('allowed')]);

    expect(state.prompt).toBeUndefined();
    expect(
      state.frozen.map((entry) => (entry.body.kind === 'prompt' ? entry.body.outcome : undefined)),
    ).toEqual(['allowed']);
  });

  it('「不可用」与「拒绝」在状态上就是两个值，不是同一个', () => {
    const rejected = run([PROMPT, closed('rejected')]);
    const unavailable = run([PROMPT, closed('unavailable')]);

    const outcomeOf = (state: ReturnType<typeof run>): unknown =>
      state.frozen.map((entry) => (entry.body.kind === 'prompt' ? entry.body.outcome : undefined));

    expect(outcomeOf(rejected)).not.toEqual(outcomeOf(unavailable));
  });

  it('运行收尾时待应答的请求按取消收场，不会永远挂在活跃区', () => {
    const state = run([PROMPT, RUN_ERROR]);

    expect(state.prompt).toBeUndefined();
    expect(
      state.frozen.map((entry) => (entry.body.kind === 'prompt' ? entry.body.outcome : undefined)),
    ).toEqual(['cancelled']);
  });

  it('应答之后运行再收尾，不会追加一条互相矛盾的记录', () => {
    const state = run([PROMPT, closed('allowed'), RUN_ERROR]);

    expect(
      state.frozen.flatMap((entry) => (entry.body.kind === 'prompt' ? [entry.body.outcome] : [])),
    ).toEqual(['allowed']);
  });
});

describe('活跃区规模与会话长度无关（design D2.5 纪律④）', () => {
  it('跑完 300 轮之后活跃区仍然是空的，静态区只增不重排', () => {
    const events: ViewEvent[] = [];
    for (let turn = 0; turn < 300; turn += 1) {
      events.push(text(`m-${turn}`, `第 ${turn} 轮的回答。`));
      events.push(toolStarted(`call-${turn}`, 'exec'));
      events.push(toolFinished(`call-${turn}`, turn));
    }
    events.push(RUN_OK);
    const state = run(events);

    // 每帧参与 diff 的只有活跃集合；它是空的，因此第 300 轮的重绘成本与第 1 轮相同。
    expect(state.activeTools).toEqual([]);
    expect(state.activeSegments).toEqual([]);
    // 300 段文本 + 300 条工具行，一条不多一条不少（没有重复冻结）。
    expect(state.frozen).toHaveLength(600);
  });

  it('归约是纯函数：同一份输入两次得到相等的状态', () => {
    const events = [toolStarted('call-a', 'a'), text('m-1', '话'), toolFinished('call-a', 2)];

    expect(run(events)).toEqual(run(events));
  });

  it('归约不改动传入的状态对象', () => {
    const before = run([toolStarted('call-a', 'a')]);
    const snapshot = JSON.stringify(before);
    reduceAll(before, [toolFinished('call-a', 1)], createLedger());

    expect(JSON.stringify(before)).toBe(snapshot);
  });
});
