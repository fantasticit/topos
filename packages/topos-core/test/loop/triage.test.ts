import { afterEach, describe, expect, it } from 'vitest';

import {
  TOOL_FAILURE_CLASSES,
  TOOL_FAILURE_CLASSIFICATION,
  classifyToolFailure,
  countsAgainstBudget,
  isFatalFailure,
} from '@/loop/failure';
import { runAgentLoop } from '@/loop/run';
import { TOOL_ERROR_CODES } from '@/tools/types';

import { failingTool, makeLoopFixture, toolStep, userInput, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 脚本用尽后假传输层重复最后一项，因此"永远调同一个工具"只要写一条。 */
const ALWAYS_CALLS_PROBE = [toolStep([{ callId: 'c1', name: 'Probe', input: { n: 1 } }])];

describe('loop/failure 三类分流表', () => {
  it('每个工具失败码都定了类，且只用这三类', () => {
    const classified = TOOL_ERROR_CODES.map((code) => TOOL_FAILURE_CLASSIFICATION[code]);

    expect(classified.filter((value) => !TOOL_FAILURE_CLASSES.includes(value))).toEqual([]);
    expect(new Set(classified)).toEqual(new Set(TOOL_FAILURE_CLASSES));
  });

  it('沙箱与启动类失败判为「从未执行」，命令类判为「执行了但失败」', () => {
    expect(TOOL_FAILURE_CLASSIFICATION['sandbox-unavailable']).toBe('never-ran');
    expect(TOOL_FAILURE_CLASSIFICATION['enforcement-insufficient']).toBe('never-ran');
    expect(TOOL_FAILURE_CLASSIFICATION['sandbox-runner-failure']).toBe('never-ran');
    expect(TOOL_FAILURE_CLASSIFICATION['launch-failed']).toBe('never-ran');
    expect(TOOL_FAILURE_CLASSIFICATION['command-failed']).toBe('ran-and-failed');
    expect(TOOL_FAILURE_CLASSIFICATION['external-tool-failed']).toBe('ran-and-failed');
    expect(TOOL_FAILURE_CLASSIFICATION['external-tool-unavailable']).toBe('ran-and-failed');
    expect(TOOL_FAILURE_CLASSIFICATION['no-match']).toBe('invalid-call');
  });

  /*
   * **只读运行里的写入尝试：回给模型 + 有刹车，但绝不终止运行。**
   *
   * 归 `never-ran` 会把整次运行掐掉——而只读会话里模型完全可以继续干只读的活
   * （读、查、报结论），因为它伸手摸了一次写工具就整轮收场，惩罚远超过错。
   * 归 `invalid-call` 则不计预算，而那一档的前提是"模型读了结果就能改对"；
   * 只读是**运行的固定属性**，改不对，重试收益恒为零，必须有刹车。
   */
  it('只读运行里的写入尝试不终止运行，但反复尝试要有刹车', () => {
    const classified = TOOL_FAILURE_CLASSIFICATION['read-only-mode'];

    expect(isFatalFailure(classified)).toBe(false);
    expect(countsAgainstBudget(classified)).toBe(true);
  });

  it('三类的处置各不相同：只有「从未执行」终止运行，只有「执行了但失败」计预算', () => {
    expect(TOOL_FAILURE_CLASSES.filter(isFatalFailure)).toEqual(['never-ran']);
    expect(TOOL_FAILURE_CLASSES.filter(countsAgainstBudget)).toEqual(['ran-and-failed']);
  });

  it('成功结果没有类别；没带码的失败落在「执行了但失败」——唯一对未知安全的一类', () => {
    expect(classifyToolFailure({ ok: true, output: '好' })).toBeUndefined();
    expect(classifyToolFailure({ ok: false, output: '不知道怎么了' })).toBe('ran-and-failed');
  });
});

describe('loop 按失败码分流：沙箱不可用不得退化成原地重试', () => {
  it('「从未执行」当场终止运行——工具只跑了一次，模型也没被再问一次', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'sandbox-unavailable');

    const result = await runAgentLoop({
      runId: 'run-fatal',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 10,
      input: userInput('跑个命令'),
    });

    // 这三条合起来才是「没有原地重试」：同一条命令没被重跑，模型也没收到错误再来一遍。
    expect(tool.inputs.length).toBe(1);
    expect(fixture.transport.requests.length).toBe(1);
    expect(result.steps).toBe(1);

    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_EXECUTION_IMPOSSIBLE');
    // 让运行停下的那次调用**必须**留在历史里，否则排障时最想看的一条恰好不见了。
    expect((await fixture.records()).filter((event) => event.type === 'tool.result').length).toBe(
      1,
    );
  });

  it('对比组：「执行了但失败」把结果丢回给模型，运行继续', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe' }]),
      toolStep([{ callId: 'c2', name: 'Probe' }]),
    ]);
    const tool = failingTool('Probe', 'command-failed');

    const result = await runAgentLoop({
      runId: 'run-retryable',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 3,
      maxToolFailures: 10,
      input: userInput('跑个命令'),
    });

    expect(tool.inputs.length).toBe(3);
    expect(fixture.transport.requests.length).toBe(3);
    expect(result.status).toBe('max_turns');
  });

  it('「执行了但失败」计入失败预算，预算耗尽即终止，不会烧到轮数上限', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    const result = await runAgentLoop({
      runId: 'run-budget',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 2,
      input: userInput('跑个命令'),
    });

    expect(result.steps).toBe(2);
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_FAILURE_BUDGET_EXHAUSTED');
  });

  it('「调用本身不合法」不计预算：同样的次数下预算纹丝不动，跑满轮数才停', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'no-match');

    const result = await runAgentLoop({
      runId: 'run-invalid',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 4,
      maxToolFailures: 2,
      input: userInput('改个文件'),
    });

    // 预算是 2，失败了 4 次却没被判为预算耗尽——第三类确实不计预算。
    expect(tool.inputs.length).toBe(4);
    expect(result.steps).toBe(4);
    expect(result.status).toBe('max_turns');
    expect(result.error).toBeUndefined();
  });
});
