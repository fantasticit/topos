/**
 * 续传不重复呈现（tasks 3.4，spec「续传不重复呈现」）。
 *
 * 这条要求的难点在于**故障现象具有欺骗性**：重复渲染看起来像模型在重复自己，
 * 不像传输出了问题。所以这里不满足于"调一次 resume 别出错"，而是直接构造
 * 三种真实的重复来源，逐一断言它们一个字都不会被呈现第二遍。
 */
import { describe, expect, it } from 'vitest';
import { createServerJournal, unknownAgentRequest } from '@topos/core/protocol';
import type { AgentEvent, ServerFrame } from '@topos/core/protocol';

import { EMPTY_TRANSCRIPT, createLedger, reduceAll } from '@/render/model.js';
import type { TranscriptState } from '@/render/types.js';
import { createSessionView } from '@/view/session-view.js';

const FIXED_TS = 1_700_000_000_000;

function journal(): ReturnType<typeof createServerJournal> {
  return createServerJournal({ runId: 'r1', now: () => FIXED_TS });
}

const STORY: readonly AgentEvent[] = [
  { type: 'run.started', runId: 'r1', sessionId: 's1' },
  { type: 'message.delta', channel: 'answer', text: '答案的前半段。', messageId: 'm-1' },
  { type: 'tool.started', callId: 'call-a', kind: 'exec', name: 'pnpm test' },
  { type: 'message.delta', channel: 'answer', text: '答案的后半段。', messageId: 'm-1' },
  {
    type: 'tool.finished',
    callId: 'call-a',
    kind: 'exec',
    name: 'pnpm test',
    status: 'ok',
    durationMs: 12,
  },
];

/** 把一串帧喂进"视图 + 归约器"，得到最终状态。模拟真实的渲染管线。 */
function render(frames: readonly ServerFrame[], fromSeq = 0): TranscriptState {
  const view = createSessionView(fromSeq === 0 ? {} : { fromSeq });
  const ledger = createLedger();
  return frames.reduce(
    (state, frame) => reduceAll(state, view.ingest(frame), ledger),
    EMPTY_TRANSCRIPT,
  );
}

function textsOf(state: TranscriptState): readonly string[] {
  return [
    ...state.frozen.flatMap((entry) => (entry.body.kind === 'text' ? [entry.body.text] : [])),
    ...state.activeSegments.map((segment) => segment.text),
  ];
}

function toolCallIdsOf(state: TranscriptState): readonly string[] {
  return state.frozen.flatMap((entry) => (entry.body.kind === 'tool' ? [entry.body.callId] : []));
}

describe('续传游标', () => {
  it('已呈现过的 seq 再来一次判重复，且不产出任何视图事件', () => {
    const log = journal();
    const first = log.event({ type: 'run.started', runId: 'r1' });
    const view = createSessionView();

    expect(view.ingest(first)).toHaveLength(1);
    expect(view.admit(first)).toEqual({ verdict: 'duplicate', seq: 1 });
    expect(view.ingest(first)).toEqual([]);
  });

  it('游标停在已见过的最大 seq —— 它就是发 resume 时该用的 fromSeq', () => {
    const log = journal();
    const view = createSessionView();
    view.ingest(log.event({ type: 'run.started', runId: 'r1' }));
    view.ingest(log.event({ type: 'notice', level: 'info', message: '一' }));

    expect(view.lastSeq).toBe(2);
  });

  it('序号有洞时明说，而不是接着渲染把缺失伪装成连续', () => {
    const gaps: { expected: number; received: number }[] = [];
    const view = createSessionView({ onGap: (gap) => gaps.push(gap) });
    const log = journal();
    const first = log.event({ type: 'run.started', runId: 'r1' });
    log.event({ type: 'notice', level: 'info', message: '被吃掉的那一帧' });
    const third = log.event({ type: 'notice', level: 'info', message: '三' });

    view.ingest(first);
    expect(view.admit(third)).toEqual({ verdict: 'gap', expected: 2, received: 3 });
    expect(gaps).toEqual([{ expected: 2, received: 3 }]);
  });

  it('从中途接上时，早于游标的历史帧一律不再呈现', () => {
    const log = journal();
    const frames = STORY.map((event) => log.event(event));
    // 前三帧已经在断线前呈现过了，续传从 seq=3 之后接上。
    const state = render(frames, 3);

    expect(textsOf(state)).toEqual(['答案的后半段。']);
  });
});

describe('断线续传后不重复渲染（tasks 3.4）', () => {
  it('服务端把边界算成闭区间、最后一帧重发一次：文本不会被拼两遍', () => {
    const log = journal();
    const frames = STORY.map((event) => log.event(event));
    const clean = render(frames);

    // 断线在第 4 帧之后；服务端补发时把第 4 帧（fromSeq 本身）也送了回来。
    const replayed = [...frames, ...frames.slice(3)];
    const resumed = render(replayed);

    expect(textsOf(resumed)).toEqual(textsOf(clean));
  });

  it('整场重放（最坏情况：服务端从头补）与只播一次得到相同的内容', () => {
    const log = journal();
    const frames = STORY.map((event) => log.event(event));

    expect(textsOf(render([...frames, ...frames]))).toEqual(textsOf(render(frames)));
  });

  it('tool.finished 被重发时不会产出第二条工具行', () => {
    const log = journal();
    const frames = STORY.map((event) => log.event(event));
    const last = frames[frames.length - 1] as ServerFrame;

    expect(toolCallIdsOf(render([...frames, last]))).toEqual(['call-a']);
  });

  it('归约器自身也幂等：即便同一条 tool.finished 绕过游标进来两次，仍只有一行', () => {
    const ledger = createLedger();
    const finished = {
      kind: 'tool-finished',
      callId: 'call-a',
      name: 'pnpm test',
      category: 'exec',
      outcome: 'ok',
      durationMs: 12,
      detail: undefined,
    } as const;
    const state = reduceAll(EMPTY_TRANSCRIPT, [finished, finished], ledger);

    // 游标是第一道防线，归约器是第二道。只有一道的话，中转方重放缓冲的 bug
    // 就会直接变成界面上的重复内容。
    expect(toolCallIdsOf(state)).toEqual(['call-a']);
  });

  it('续传补发 tool.started 时，已结算的调用不复活回活跃区', () => {
    const log = journal();
    const frames = STORY.map((event) => log.event(event));
    const startedFrame = frames[2] as ServerFrame;
    const state = render([...frames, startedFrame]);

    expect(state.activeTools).toEqual([]);
  });

  it('只见过 tool.finished（没见过 started）时照样渲染得出一行', () => {
    const log = journal();
    const frames = STORY.map((event) => log.event(event));
    // 从 seq=3 之后接上，`tool.started`（seq=3）永远不会被看到。
    const state = render(frames, 3);

    expect(toolCallIdsOf(state)).toEqual(['call-a']);
  });
});

describe('请求帧进的是待应答面板，不是一行输出', () => {
  const VIOLATION = {
    kind: 'path.outside',
    path: '/etc/hosts',
    workspaceRoot: '/ws',
    access: 'write',
  } as const;

  it('请求帧被记进待应答清单，并产出一块结构化的待应答面板', () => {
    const log = journal();
    const view = createSessionView();
    const events = view.ingest(log.request('req-1', { type: 'permission', violation: VIOLATION }));

    // 它**不是**一条 note：note 描述已发生的事实，而请求是运行正卡在上面等答复的东西。
    expect(events).toEqual([
      {
        kind: 'prompt-opened',
        prompt: {
          id: 'req-1',
          body: {
            kind: 'approval',
            boundary: {
              kind: 'path-outside',
              subject: VIOLATION.path,
              detail: VIOLATION.workspaceRoot,
              access: 'write',
              enforcedBy: undefined,
            },
            toolName: undefined,
            callId: undefined,
            candidates: [],
          },
        },
      },
    ]);
    expect(view.pendingRequestIds).toEqual(['req-1']);
  });

  it('认领一次即从清单划掉——同一个请求应答不了第二次', () => {
    const log = journal();
    const view = createSessionView();
    view.ingest(log.request('req-1', { type: 'permission', violation: VIOLATION }));

    expect(view.claim('req-1')?.id).toBe('req-1');
    expect(view.claim('req-1')).toBeUndefined();
    expect(view.pendingRequestIds).toEqual([]);
  });

  it('本端不认识的请求类型不画成会被按错的选择题，只留一条提示', () => {
    const log = journal();
    const admissions: string[] = [];
    const view = createSessionView({
      onRequest: (admission) => admissions.push(admission.verdict),
    });
    // 解码器把不认识的请求归一化成逃生舱形态，界面拿到的就是这个。
    const frame = log.request(
      'req-9',
      unknownAgentRequest('plugin.custom', { type: 'plugin.custom', anything: 1 }),
    );

    const events = view.ingest(frame);

    expect(admissions).toEqual(['unsupported']);
    expect(events.map((event) => event.kind)).toEqual(['note']);
    expect(view.pendingRequestIds).toEqual([]);
  });
});
