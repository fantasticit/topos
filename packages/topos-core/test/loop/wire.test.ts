/**
 * Wire：一次把三件事凑齐的完整运行（tasks 7.1）。
 *
 * 单元测试各自证明了并行、审批、重试三条性质，但它们**从未同时发生过**。
 * 而这三者恰好互相踩：重试会让"第几次请求"错位，审批会在并发的中途插入一次
 * 等待应答，被拒的那一个又必须不影响另外两个已经跑完的结果。本文件把它们
 * 塞进同一次 `runAgentLoop`，然后把**宿主看到的整个事件序列**与终态钉死。
 *
 * 两处刻意的取舍，都是为了不写出会随机翻红的用例：
 *
 *  1. **绝不真的等**。退避基数归零 + 假睡眠两道保险；审批的倒计时注入成"永不到点"。
 *     单测里等五百毫秒或五分钟，等于把这两条分支交给运气。
 *  2. **并发下的到达顺序不作数**。`tool.started` / `tool.finished` 谁先谁后由调度决定，
 *     因此断言前先把**连续的一段工具事件按调用标识归位**，再整体 `toEqual`。
 *     顺序里真正有意义的那部分（同一调用的开始必在结束之前、工具事件整体夹在
 *     重试通知与收尾增量之间）另有断言单独守住。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { LoopRunResult } from '@/loop/types';
import { runAgentLoop } from '@/loop/run';
import { createModelClient } from '@/model/client';
import type { RetryAttemptInfo } from '@/model/retry';
import { isSuccessfulRun, type AgentEvent } from '@/protocol/events';
import type { BoundaryViolation, BoundaryViolationKind } from '@/protocol/requests';
import { createApprovalGate } from '@/security/approval';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import type { ApprovalGate } from '@/security/types';
import type { AssistantMessageEvent, ToolResultEvent } from '@/session/types';
import type { Tool, ToolInputSchema, ToolResult } from '@/tools/types';

import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type FakeTool,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const ANY_SCHEMA: ToolInputSchema = { type: 'object', properties: {} };

/** 永不到点的倒计时：审批的超时分支在本用例里不该被走到，注入它即可证伪。 */
const NEVER: TimeoutSeam = (): Countdown => ({
  expired: new Promise<void>(() => {}),
  cancel: () => {},
});

const PATH_VIOLATION: BoundaryViolation = {
  kind: 'path.outside',
  path: '/outside/secret',
  workspaceRoot: '/ws',
  access: 'write',
};

/**
 * 把"进入"与"离开"写进同一条轨迹。
 *
 * 并行的轨迹是 `进A 进B 出A 出B`（两个都进去了才有人出来），串行的是 `进A 出A 进B 出B`。
 * 比断言墙上时间可靠得多——后者在负载高的机器上会随机翻车。
 */
function tracingTool(name: string, trace: string[]): Tool {
  return {
    name,
    description: `轨迹工具 ${name}`,
    inputSchema: ANY_SCHEMA,
    async execute(input: unknown): Promise<ToolResult> {
      const id = (input as { id?: string } | null)?.id ?? '?';
      trace.push(`进${id}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      trace.push(`出${id}`);
      return { ok: true, output: `${name}:${id}` };
    },
  };
}

/** 应答通道实际收到的东西。空数组即"审批压根没被发起"。 */
interface AskedRecord {
  readonly callId: string;
  readonly approvalId: string;
  readonly kind: BoundaryViolationKind;
  readonly input: unknown;
}

interface WiredRun {
  readonly fixture: LoopFixture;
  readonly result: LoopRunResult;
  readonly trace: readonly string[];
  /** 被拒调用背后的工具。`inputs` 为空即"它真的没被执行"。 */
  readonly vault: FakeTool;
  readonly gate: ApprovalGate;
  readonly retries: readonly RetryAttemptInfo[];
  readonly asked: readonly AskedRecord[];
}

/**
 * 跑一次三合一的运行。
 *
 * 脚本三项按序被消费：第一次请求以 429 告终（可重试）→ 重试后一次响应给出三个
 * 工具调用（前两个并发跑完，第三个越界被拒）→ 第三次请求 `end_turn` 收尾。
 */
async function wire(): Promise<WiredRun> {
  const current = await makeLoopFixture([
    { throws: Object.assign(new Error('端点限流，请稍后再试'), { status: 429 }) },
    toolStep([
      { callId: 'c1', name: 'Probe', input: { id: 'c1' } },
      { callId: 'c2', name: 'Probe', input: { id: 'c2' } },
      { callId: 'c3', name: 'Vault', input: { secret: 'k' } },
    ]),
    textStep('两处都查过了，越界的那次没做。'),
  ]);
  fixture = current;

  const trace: string[] = [];
  const vault = fakeTool({ name: 'Vault' });
  const asked: AskedRecord[] = [];
  const retries: RetryAttemptInfo[] = [];

  const gate = createApprovalGate({
    // 边界判定按**调用标识**给：同一批调用里只有 c3 越界，另外两个照常跑。
    guard: (subject) => (subject.callId === 'c3' ? PATH_VIOLATION : undefined),
    timer: NEVER,
    permission: async (request, context) => {
      asked.push({
        callId: context.callId,
        approvalId: context.approvalId,
        kind: request.violation.kind,
        input: context.input,
      });
      return { type: 'permission', decision: 'rejected', reason: '不许碰工作区之外的东西。' };
    },
  });

  // 夹具自带的客户端用真退避（缺省 500 毫秒起步），这里必须换掉：单测绝不真的等。
  const model = createModelClient({
    transport: current.transport,
    events: current.sink,
    retry: {
      baseDelayMs: 0,
      sleep: async () => {},
      onRetry: (info) => {
        retries.push(info);
      },
    },
  });

  let clock = 1_000;
  const result = await runAgentLoop({
    runId: 'run-wire',
    log: current.log,
    model,
    modelName: 'test-model',
    tools: [tracingTool('Probe', trace), vault],
    toolContext: current.toolContext,
    gate,
    events: current.sink,
    input: userInput('并行查两处，顺带碰一次工作区之外的东西'),
    now: () => (clock += 5),
  });

  return { fixture: current, result, trace, vault, gate, retries, asked };
}

/** 事件的稳定投影：只留判别值与关键字段，不碰任何文案。 */
interface Projected {
  readonly text: string;
  /** 工具事件的归位键；非工具事件为 undefined。 */
  readonly toolKey: string | undefined;
}

function plain(text: string): Projected {
  return { text, toolKey: undefined };
}

function project(event: AgentEvent): Projected {
  switch (event.type) {
    case 'run.started':
      return plain('run.started');
    case 'run.finished':
      return plain(`run.finished(${event.status})`);
    case 'notice':
      return plain(`notice(${event.code ?? '无码'})`);
    case 'message.delta':
      return plain(`message.delta(${event.channel})`);
    case 'message.end':
      return plain(`message.end(${event.channel})`);
    case 'tool.pending':
      // 带上 callId：三条一模一样的 `tool.pending` 在期望清单里读不出信息，
      // 而"三个不同的调用各报了一次"正是这里要看清的事。
      // 归位键留空：入参还在生成，这一条不参与「按调用归组」的那套投影。
      return plain(`tool.pending(${event.callId})`);
    case 'tool.started':
      return { text: `tool.started(${event.callId})`, toolKey: `${event.callId}#0` };
    case 'tool.progress':
      return { text: `tool.progress(${event.callId})`, toolKey: `${event.callId}#0.5` };
    case 'tool.finished':
      return {
        text: `tool.finished(${event.callId},${event.status})`,
        toolKey: `${event.callId}#1`,
      };
    default:
      return plain(event.type);
  }
}

/**
 * 把**连续的一段工具事件**按 `调用标识#阶段` 归位，其余事件保持原位。
 *
 * 这样整条序列仍然可以整体 `toEqual`：非工具事件之间的相对次序、以及工具事件
 * 作为一整段落在哪两条事件之间，都还被钉着；被放过的只有并发本就不保证的那一维。
 */
function canonicalize(events: readonly AgentEvent[]): readonly string[] {
  const output: string[] = [];
  let block: Projected[] = [];
  const flush = (): void => {
    block.sort((left, right) => ((left.toolKey ?? '') < (right.toolKey ?? '') ? -1 : 1));
    output.push(...block.map((item) => item.text));
    block = [];
  };

  for (const item of events.map(project)) {
    if (item.toolKey === undefined) {
      flush();
      output.push(item.text);
    } else {
      block.push(item);
    }
  }
  flush();
  return output;
}

interface ToolEventMark {
  readonly index: number;
  readonly callId: string;
  readonly phase: 'tool.started' | 'tool.finished';
}

function toolEventMarks(events: readonly AgentEvent[]): readonly ToolEventMark[] {
  return events.flatMap((event, index) =>
    event.type === 'tool.started' || event.type === 'tool.finished'
      ? [{ index, callId: event.callId, phase: event.type }]
      : [],
  );
}

describe('loop/wire 并行 + 审批 + 重试的一次完整运行', () => {
  it('宿主看到的整条事件序列被整体固定，且终态只有一个', async () => {
    const run = await wire();

    expect(canonicalize(run.fixture.events)).toEqual([
      'run.started',
      // 重试对宿主可见：没有这一条，用户只会看到长时间卡住。
      'notice(MODEL_RETRY)',
      // 三次调用的入参都在同一段流里生成完，因此三条 `tool.pending` 连着到达、
      // 都早于第一次 `tool.started`——这正是它要覆盖的那段静默。
      'tool.pending(c1)',
      'tool.pending(c2)',
      'tool.pending(c3)',
      'tool.started(c1)',
      'tool.finished(c1,ok)',
      'tool.started(c2)',
      'tool.finished(c2,ok)',
      // 被拒的那个照样有成对事件，界面才画得出"这一步被否了"。
      'tool.started(c3)',
      'tool.finished(c3,rejected)',
      'message.delta(answer)',
      // 文本段收尾就在这里明说，界面无需等 run.finished 才敢冻结（协议增补一）。
      'message.end(answer)',
      'run.finished(ok)',
    ]);
    expect(run.fixture.events.filter((event) => event.type === 'run.finished').length).toBe(1);
  });

  it('每个工具事件都带调用标识，同一调用的开始必在结束之前', async () => {
    const run = await wire();
    const marks = toolEventMarks(run.fixture.events);

    expect(marks.length).toBe(6);
    expect(marks.filter((mark) => mark.callId === '').length).toBe(0);
    expect(
      ['c1', 'c2', 'c3'].map((callId) => {
        const started = marks.findIndex(
          (mark) => mark.callId === callId && mark.phase === 'tool.started',
        );
        const finished = marks.findIndex(
          (mark) => mark.callId === callId && mark.phase === 'tool.finished',
        );
        return { callId, paired: started >= 0 && finished > started };
      }),
    ).toEqual([
      { callId: 'c1', paired: true },
      { callId: 'c2', paired: true },
      { callId: 'c3', paired: true },
    ]);
  });

  it('两个未越界的调用真的并发执行，而被拒的那个压根没被执行', async () => {
    const run = await wire();

    // 前两条一定都是"进"：串行的话第二条会是"出"。顺序本身不作数，故各自排序后比对。
    expect([...run.trace.slice(0, 2)].sort()).toEqual(['进c1', '进c2']);
    expect([...run.trace.slice(2)].sort()).toEqual(['出c1', '出c2']);
    expect(run.vault.inputs).toEqual([]);
  });

  it('一个调用被拒，另外两个已完成的结果一份不少地留了下来', async () => {
    const run = await wire();

    expect(run.result.toolOutcomes.map((outcome) => `${outcome.callId}:${outcome.status}`)).toEqual(
      ['c1:ok', 'c2:ok', 'c3:rejected'],
    );
    expect(run.result.toolOutcomes.map((outcome) => outcome.result.ok)).toEqual([
      true,
      true,
      false,
    ]);
    // 兄弟调用的产出必须原样在手：任何把"拒绝"写成异常的实现都会在这里丢掉它们。
    expect(
      run.result.toolOutcomes
        .filter((outcome) => outcome.status === 'ok')
        .map((outcome) => outcome.result.output),
    ).toEqual(['Probe:c1', 'Probe:c2']);
  });

  it('审批只对越界的那次调用发起，裁决绑定到具体调用与冻结的参数', async () => {
    const run = await wire();
    const rejected = run.result.toolOutcomes.find((outcome) => outcome.callId === 'c3');

    expect(
      run.asked.map((record) => ({
        callId: record.callId,
        kind: record.kind,
        input: record.input,
      })),
    ).toEqual([{ callId: 'c3', kind: 'path.outside', input: { secret: 'k' } }]);
    expect(rejected?.approval?.decision).toBe('rejected');
    expect(rejected?.approval?.cause).toBe('answered');
    expect(rejected?.approval?.callId).toBe('c3');
    // 同一个审批标识：裁决绑的是这一次调用，不是"这个工具"。
    expect(rejected?.approval?.approvalId).toBe(run.asked[0]?.approvalId);
    expect(rejected?.approval?.input).toEqual({ secret: 'k' });
    expect(
      [...run.gate.decisions]
        .sort((left, right) => (left.callId < right.callId ? -1 : 1))
        .map((decision) => `${decision.callId}:${decision.decision}:${decision.cause}`),
    ).toEqual([
      'c1:allowed-once:not-required',
      'c2:allowed-once:not-required',
      'c3:rejected:answered',
    ]);
  });

  it('终态、步数与用量三者对得上，重试不计进步数', async () => {
    const run = await wire();

    expect(run.result.status).toBe('ok');
    expect(run.result.reason).toBe('end_turn');
    expect(isSuccessfulRun(run.result.status)).toBe(true);
    expect(run.result.error).toBeUndefined();
    expect(run.result.turns).toEqual([
      { index: 0, steps: 2, outcome: 'completed', reason: undefined },
    ]);
    // 三次传输层请求，但只有两次成功的模型请求——重试不该被计成一步。
    expect(run.fixture.transport.requests.length).toBe(3);
    expect(run.result.steps).toBe(2);
    expect(run.result.usage.turns).toBe(2);
    expect(run.result.usage.inputTokens).toBe(20);
    expect(run.result.usage.outputTokens).toBe(8);
    expect(run.result.usage.wallMs).toBeGreaterThan(0);
    expect(run.retries.map((info) => `${info.category}:${info.code}`)).toEqual([
      'rate-limit:MODEL_RATE_LIMITED',
    ]);
  });

  it('会话日志里事实完整：工具结果与工具调用一一对应，被拒的那条也在', async () => {
    const run = await wire();
    const records = await run.fixture.records();
    const modelMessages = records.filter(
      (event): event is AssistantMessageEvent => event.type === 'assistant.message',
    );
    const results = records.filter(
      (event): event is ToolResultEvent => event.type === 'tool.result',
    );

    expect(modelMessages.length).toBe(2);
    expect(results.length).toBe(3);
    const calledIds = modelMessages.flatMap((event) =>
      (event.toolCalls ?? []).map((call) => call.callId),
    );
    expect(calledIds).toEqual(['c1', 'c2', 'c3']);
    expect(results.map((event) => event.callId)).toEqual(calledIds);
    expect(
      results.map((event) => `${event.callId}:${event.name}:${String(event.isError)}`),
    ).toEqual(['c1:Probe:false', 'c2:Probe:false', 'c3:Vault:true']);
    expect(results.map((event) => event.approvalId)).toEqual(
      run.result.toolOutcomes.map((outcome) => outcome.approval?.approvalId),
    );
  });
});
