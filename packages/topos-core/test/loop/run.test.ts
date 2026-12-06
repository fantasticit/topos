import { afterEach, describe, expect, it } from 'vitest';

import { AGENT_PRE_STEP, AGENT_TURN_STOPPING, type PreStepDecision } from '@/loop/events';
import { runAgentLoop } from '@/loop/run';
import { DEGRADATION_NOTICE_CODES, TURN_NOTICE_CODES } from '@/loop/types';
import { createModelClient } from '@/model/client';
import {
  ModelError,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportRequest,
} from '@/model/types';
import { isSuccessfulRun, type RunFinishedEvent } from '@/protocol/events';
import { createRegistry } from '@/registry/index';
import type { ModelMessage, ModelVisibleEvent } from '@/session/types';

import {
  completion,
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  truncatedStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function finishedEvents(f: LoopFixture): readonly RunFinishedEvent[] {
  return f.events.filter((event): event is RunFinishedEvent => event.type === 'run.finished');
}

function noticeCount(f: LoopFixture, code: string): number {
  return f.events.filter((event) => event.type === 'notice' && event.code === code).length;
}

function sourceTypesOf(messages: readonly ModelMessage[]): readonly string[] {
  return messages.map((message) => message.origin.sourceType);
}

describe('loop/run 轮次与步骤', () => {
  it('模型请求与工具执行把真实开始时刻和端到端耗时写进会话日志', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe' }]),
      textStep('完成'),
    ]);
    let clock = 1_000;
    const baseModel = fixture.model;
    const model = {
      ...baseModel,
      async call(...args: Parameters<typeof baseModel.call>) {
        clock += 40;
        return baseModel.call(...args);
      },
    };
    const tool = {
      name: 'Probe',
      description: '计时工具',
      inputSchema: { type: 'object' as const, properties: {} },
      async execute() {
        clock += 25;
        return { ok: true as const, output: '完成' };
      },
    };

    await runAgentLoop({
      runId: 'run-timing',
      log: fixture.log,
      model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('执行'),
      now: () => clock,
    });

    const records = await fixture.records();
    const modelMessages = records.filter((event) => event.type === 'assistant.message');
    const results = records.filter((event) => event.type === 'tool.result');
    expect(modelMessages.map(({ at, durationMs }) => ({ at, durationMs }))).toEqual([
      { at: 1_000, durationMs: 40 },
      { at: 1_065, durationMs: 40 },
    ]);
    expect(results.map(({ at, durationMs }) => ({ at, durationMs }))).toEqual([
      { at: 1_040, durationMs: 25 },
    ]);
  });

  it('工具欠请求时同一轮次内继续下一步，而不是结束轮次', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe' }]),
      textStep('干完了'),
    ]);
    const tool = fakeTool({ name: 'Probe' });

    const result = await runAgentLoop({
      runId: 'run-1',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('去查一下'),
    });

    expect(result.status).toBe('ok');
    expect(result.steps).toBe(2);
    expect(tool.inputs.length).toBe(1);
    // 两步同属一个轮次：轮次记录只有一条，且它自己说自己跑了两步。
    expect(result.turns).toEqual([{ index: 0, steps: 2, outcome: 'completed', reason: undefined }]);
    expect(fixture.transport.requests.length).toBe(2);
  });

  it('被拒绝的轮次仍产生一条持久轮次记录', async () => {
    fixture = await makeLoopFixture([textStep('不该跑到这里')]);
    const registry = createRegistry();
    registry.events.use(AGENT_PRE_STEP, async (): Promise<PreStepDecision> => ({
      kind: 'reject',
      reason: '策略不允许',
    }));

    const result = await runAgentLoop({
      runId: 'run-2',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      bus: registry.events,
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.turns).toEqual([
      { index: 0, steps: 0, outcome: 'rejected', reason: '策略不允许' },
    ]);
    expect(fixture.transport.requests.length).toBe(0);
    expect(await fixture.noticeCount(TURN_NOTICE_CODES.rejected)).toBe(1);
    expect(await fixture.noticeCount(TURN_NOTICE_CODES.started)).toBe(1);
    expect(await fixture.noticeCount(TURN_NOTICE_CODES.ended)).toBe(1);
  });

  it('首次认领为空的轮次仍产生一条持久轮次记录', async () => {
    fixture = await makeLoopFixture([textStep('不该跑到这里')]);

    const result = await runAgentLoop({
      runId: 'run-3',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: [],
    });

    expect(result.turns).toEqual([{ index: 0, steps: 0, outcome: 'empty', reason: undefined }]);
    expect(fixture.transport.requests.length).toBe(0);
    expect(await fixture.noticeCount(TURN_NOTICE_CODES.empty)).toBe(1);
    expect(await fixture.noticeCount(TURN_NOTICE_CODES.ended)).toBe(1);
  });

  it('轮次关闭之后才到的输入开一个新轮次，两条记录各自独立', async () => {
    fixture = await makeLoopFixture([textStep('第一轮'), textStep('第二轮')]);
    // 中间那个空认领是关键：它让第一个轮次"无所欠"从而关闭，随后到的输入才算新轮次。
    const script: readonly (readonly ModelVisibleEvent[])[] = [
      userInput('一'),
      [],
      userInput('二'),
      [],
    ];
    let cursor = 0;

    const result = await runAgentLoop({
      runId: 'run-4',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      claim: () => script[(cursor += 1) - 1] ?? [],
    });

    expect(result.turns.map((turn) => turn.index)).toEqual([0, 1]);
    expect(result.turns.map((turn) => turn.steps)).toEqual([1, 1]);
    expect(result.steps).toBe(2);
    expect(finishedEvents(fixture).length).toBe(1);
  });
});

describe('loop/run 模型历史严格由日志投影', () => {
  it('发给模型的每条消息都带着日志出身，且顺序与日志一致', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe' }]),
      textStep('好了'),
    ]);

    await runAgentLoop({
      runId: 'run-5',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('查一下'),
    });

    const [first, second] = fixture.transport.requests as readonly TransportRequest[];
    expect(sourceTypesOf(first?.messages ?? [])).toEqual(['user.message']);
    expect(sourceTypesOf(second?.messages ?? [])).toEqual([
      'user.message',
      'assistant.message',
      'tool.result',
    ]);

    // 出身戳指向的必须是这条会话日志里真实存在的序号，而不是循环自己拼出来的东西。
    const seqs = (await fixture.log.records()).map((record) => record.seq);
    const origins = (second?.messages ?? []).map((message) => message.origin);
    expect(origins.map((origin) => origin.sessionId)).toEqual([
      'sess-loop',
      'sess-loop',
      'sess-loop',
    ]);
    expect(origins.filter((origin) => !seqs.includes(origin.seq))).toEqual([]);
  });

  it('拦截器改写的输入照样落日志，模型看到的与日志里的是同一份', async () => {
    fixture = await makeLoopFixture([textStep('收到')]);
    const registry = createRegistry();
    registry.events.use(AGENT_PRE_STEP, async (): Promise<PreStepDecision> => ({
      kind: 'proceed',
      claim: { inputs: [{ type: 'user.message', text: '改写后的输入' }] },
    }));

    await runAgentLoop({
      runId: 'run-6',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      bus: registry.events,
      events: fixture.sink,
      input: userInput('原始输入'),
    });

    const texts = (await fixture.records()).flatMap((event) =>
      event.type === 'user.message' ? [event.text] : [],
    );
    expect(texts).toEqual(['改写后的输入']);
    const sent = fixture.transport.requests[0]?.messages ?? [];
    expect(
      sent.flatMap((message) =>
        message.content.map((block) => (block.kind === 'text' ? block.text : '')),
      ),
    ).toEqual(['改写后的输入']);
  });
});

describe('loop/run 中止与终态', () => {
  it('中止发生在模型请求进行中时也有终态，宿主不会无限等待', async () => {
    fixture = await makeLoopFixture([textStep('永远到不了')]);
    const controller = new AbortController();
    // 传输层刻意无视信号一直挂着：只靠主流程自己发现中止的实现会在这里永远回不来。
    const hanging: ModelTransport = {
      id: 'hanging',
      stream: (): AsyncIterable<ModelStreamChunk> => ({
        [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
      }),
    };
    setTimeout(() => controller.abort(), 5);

    const result = await runAgentLoop({
      runId: 'run-7',
      log: fixture.log,
      model: createModelClient({ transport: hanging, events: fixture.sink }),
      modelName: 'test-model',
      signal: controller.signal,
      events: fixture.sink,
      input: userInput('慢慢来'),
    });

    expect(result.status).toBe('interrupted');
    expect(result.reason).toBe('interrupted');
    expect(finishedEvents(fixture).map((event) => event.status)).toEqual(['interrupted']);
  });

  it('运行开始前就已中止：照样恰好一个终态事件', async () => {
    fixture = await makeLoopFixture([textStep('不该跑')]);
    const controller = new AbortController();
    controller.abort();

    const result = await runAgentLoop({
      runId: 'run-8',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      signal: controller.signal,
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.status).toBe('interrupted');
    expect(finishedEvents(fixture).length).toBe(1);
  });

  it('中止与主流程收尾同时到达时，宿主仍只收到一个终态事件', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Slow' }]), textStep('收尾')]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);

    const result = await runAgentLoop({
      runId: 'run-9',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Slow', delayMs: 40 })],
      toolContext: fixture.toolContext,
      signal: controller.signal,
      events: fixture.sink,
      input: userInput('慢工具'),
    });
    // 让被丢下的主流程有充分时间跑完并试图再收一次尾。
    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(result.status).toBe('interrupted');
    expect(finishedEvents(fixture).length).toBe(1);
  });

  it('模型客户端自己报「已中止」时判为中止，不混进错误', async () => {
    fixture = await makeLoopFixture([{ throws: new ModelError('MODEL_ABORTED', '运行已被中止') }]);

    const result = await runAgentLoop({
      runId: 'run-aborted',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.status).toBe('interrupted');
    expect(result.error).toBeUndefined();
    expect(finishedEvents(fixture).map((event) => event.status)).toEqual(['interrupted']);
  });

  it('宿主的事件出口抛错也不会让终态丢失或重复', async () => {
    fixture = await makeLoopFixture([textStep('好')]);
    let seen = 0;

    const result = await runAgentLoop({
      runId: 'run-10',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      input: userInput('你好'),
      events: (event) => {
        if (event.type === 'run.finished') {
          seen += 1;
        }
        throw new Error('界面挂了');
      },
    });

    expect(result.status).toBe('ok');
    expect(seen).toBe(1);
  });
});

describe('loop/run 终止原因', () => {
  it('达到最大轮数时终止原因是最大轮数，不得报告为正常结束', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Probe' }])]);

    const result = await runAgentLoop({
      runId: 'run-11',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      maxTurns: 2,
      events: fixture.sink,
      input: userInput('一直调工具'),
    });

    expect(result.status).toBe('max_turns');
    expect(result.reason).toBe('max_turns');
    expect(isSuccessfulRun(result.status)).toBe(false);
    expect(result.steps).toBe(2);
    expect(noticeCount(fixture, 'MAX_TURNS_REACHED')).toBe(1);
  });

  it('输出被长度上限截断时是独立的 truncated，不混进 ok 也不混进 error', async () => {
    fixture = await makeLoopFixture([truncatedStep('半句话')]);

    const result = await runAgentLoop({
      runId: 'run-12',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('写长文'),
    });

    expect(result.status).toBe('truncated');
    expect(result.reason).toBe('max_output_tokens');
    expect(isSuccessfulRun(result.status)).toBe(false);
    expect(finishedEvents(fixture).map((event) => event.status)).toEqual(['truncated']);
    expect(finishedEvents(fixture).map((event) => event.error)).toEqual([undefined]);
    expect(noticeCount(fixture, 'OUTPUT_TRUNCATED')).toBe(1);
  });

  it('用量逐级汇总到运行级，墙上时间由本层填', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Probe' }]), textStep('好')]);
    let clock = 1000;

    const result = await runAgentLoop({
      runId: 'run-13',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('查'),
      now: () => (clock += 5),
    });

    expect(result.usage.turns).toBe(2);
    expect(result.usage.inputTokens).toBe(20);
    expect(result.usage.wallMs).toBeGreaterThan(0);
  });

  it('模型调用彻底失败时保留下层错误码，不换成循环自己的泛化分类', async () => {
    fixture = await makeLoopFixture([{ throws: { status: 401, message: '密钥无效' } }]);

    const result = await runAgentLoop({
      runId: 'run-14',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('MODEL_UNAUTHORIZED');
    expect(finishedEvents(fixture).map((event) => event.error?.code)).toEqual([
      'MODEL_UNAUTHORIZED',
    ]);
  });

  it('余额耗尽一次即终止，失败类别随运行终态帧送到宿主', async () => {
    fixture = await makeLoopFixture([
      { throws: { status: 429, code: 'insufficient_quota', message: '余额不足' } },
      textStep('不该走到这里'),
    ]);

    const result = await runAgentLoop({
      runId: 'run-quota',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.status).toBe('error');
    expect(finishedEvents(fixture).map((event) => event.error)).toEqual([
      expect.objectContaining({ code: 'insufficient_quota', category: 'quota-exhausted' }),
    ]);
  });
});

describe('loop/run 请求装配', () => {
  it('工具模式、元数据与输出上限原样透传给传输层', async () => {
    fixture = await makeLoopFixture([textStep('好')]);

    await runAgentLoop({
      runId: 'run-assemble',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      metadata: ['扩展：无'],
      maxOutputTokens: 512,
      events: fixture.sink,
      input: userInput('你好'),
    });

    const request = fixture.transport.requests[0];
    expect(request?.tools?.map((tool) => tool.name)).toEqual(['Probe']);
    expect(request?.metadata).toEqual(['扩展：无']);
    expect(request?.maxOutputTokens).toBe(512);
  });

  it('没有工具时不往请求里塞空工具表', async () => {
    fixture = await makeLoopFixture([textStep('好')]);

    await runAgentLoop({
      runId: 'run-no-tools',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(fixture.transport.requests[0]?.tools).toBeUndefined();
  });
});

describe('loop/run 降级留痕', () => {
  it('端点没有流式接口时，每次调用都在会话日志里留下降级痕迹', async () => {
    fixture = await makeLoopFixture([completion('好的')], { streaming: false });

    await runAgentLoop({
      runId: 'run-15',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(await fixture.noticeCount(DEGRADATION_NOTICE_CODES.streaming)).toBe(1);
  });
});

describe('loop/run 拦截点', () => {
  it('轮次终止拦截器能拿到本轮结局，但改变不了终止这件事', async () => {
    fixture = await makeLoopFixture([textStep('好')]);
    const registry = createRegistry();
    const seen: string[] = [];
    // 刻意**不**调用 next()：中断链条也只是跳过后续环节，轮次照样结束。
    registry.events.use(AGENT_TURN_STOPPING, async (payload) => {
      seen.push(`${payload.turnIndex}:${payload.outcome}:${payload.steps}`);
    });

    const result = await runAgentLoop({
      runId: 'run-16',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      bus: registry.events,
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(seen).toEqual(['0:completed:1']);
    expect(result.turns.length).toBe(1);
    expect(result.status).toBe('ok');
  });
});
