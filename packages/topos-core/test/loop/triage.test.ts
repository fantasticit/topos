import { afterEach, describe, expect, it } from 'vitest';

import {
  NOT_INVOCABLE_EXIT_CODES,
  TOOL_FAILURE_CLASSES,
  TOOL_FAILURE_CLASSIFICATION,
  classifyToolFailure,
  countsAgainstBudget,
  countsAgainstRetryBudget,
  isFatalFailure,
} from '@/loop/failure';
import { runAgentLoop } from '@/loop/run';
import { TOOL_ERROR_CODES } from '@/tools/types';

import {
  fakeTool,
  failingTool,
  makeLoopFixture,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 脚本用尽后假传输层重复最后一项，因此"永远调同一个工具"只要写一条。 */
const ALWAYS_CALLS_PROBE = [toolStep([{ callId: 'c1', name: 'Probe', input: { n: 1 } }])];

describe('loop/failure 四类分流表', () => {
  it('每个工具失败码都定了类，且只用这四类', () => {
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

  it('四类的处置各不相同：只有「从未执行」终止运行，两份预算各自只收一类', () => {
    expect(TOOL_FAILURE_CLASSES.filter(isFatalFailure)).toEqual(['never-ran']);
    expect(TOOL_FAILURE_CLASSES.filter(countsAgainstBudget)).toEqual(['ran-and-failed']);
    expect(TOOL_FAILURE_CLASSES.filter(countsAgainstRetryBudget)).toEqual(['ran-but-retryable']);
  });

  /*
   * **超时与"编译报错"不是同一件事。**
   *
   * 前者说"这条路没走完"（装依赖被墙钟收走、第二次走缓存就过了），后者说"这条路走不通"。
   * 同档收费的后果是前者按后者的松紧被刹住，而它们的重试价值差着一个数量级。
   */
  it('超时自成一档：不吃主预算，但仍然计费', () => {
    const timeout = TOOL_FAILURE_CLASSIFICATION['timeout'];

    expect(timeout).toBe('ran-but-retryable');
    expect(countsAgainstBudget(timeout)).toBe(false);
    expect(countsAgainstRetryBudget(timeout)).toBe(true);
    // 不计费这条路没走：超时烧的是墙钟，完全不收费等于放开一条能把时间耗光的路。
    expect(isFatalFailure(timeout)).toBe(false);
  });

  /*
   * **命令名写错了，性质上就是"读了结果就能改对"。**
   *
   * `command-failed` 这一格此前混着三种东西：把脚本名记错、环境抖动、真故障。
   * 三种全按真故障收费，而第一种正是 `invalid-call` 的定义。
   */
  it('退出码说「这条命令压根调不起来」时不计预算，其余非零照旧计', () => {
    for (const exitCode of NOT_INVOCABLE_EXIT_CODES) {
      expect(classifyToolFailure({ ok: false, code: 'command-failed', exitCode, output: '' })).toBe(
        'invalid-call',
      );
    }

    expect(
      classifyToolFailure({ ok: false, code: 'command-failed', exitCode: 1, output: '' }),
    ).toBe('ran-and-failed');
  });

  /*
   * **判不出退出码时退回计费**，不许因为判不出就不计——那是把"不知道"读成了"没问题"。
   * 被信号杀死时退出码就是 `null`，这条路真实存在。
   */
  it('退出码缺席或为 null 时退回「执行了但失败」', () => {
    expect(classifyToolFailure({ ok: false, code: 'command-failed', output: '' })).toBe(
      'ran-and-failed',
    );
    expect(
      classifyToolFailure({ ok: false, code: 'command-failed', exitCode: null, output: '' }),
    ).toBe('ran-and-failed');
  });

  /*
   * **这道细化只作用于 `command-failed` 一格。**
   *
   * 别的失败码压根没有"退出码"这个概念，让 127 对它们也生效等于给每一个码开一道
   * 说不清来历的旁路——只读拒绝带着一个 127 就能洗成不计费，那道刹车就没了。
   */
  it('别的失败码带着同样的退出码时分类纹丝不动', () => {
    expect(
      classifyToolFailure({ ok: false, code: 'read-only-mode', exitCode: 127, output: '' }),
    ).toBe('ran-and-failed');
    expect(
      classifyToolFailure({ ok: false, code: 'sandbox-unavailable', exitCode: 127, output: '' }),
    ).toBe('never-ran');
  });

  /*
   * **可写运行里的沙箱拒绝，退出码恰好是 126 时也不许变免费。**
   *
   * 这一条是独立评审逼出来的，而且上面那条覆盖不到它：`126`（"找到了但不可执行"）
   * 正是 exec 被沙箱拦下时壳会给的码，而那次失败此前落的是兜底的 `command-failed`
   * ——于是实测下来它被判成 `invalid-call`，一分钱不花。
   *
   * 修法不在这张表上，在**那次失败该叫什么**（`tools/types.ts` 的 `sandbox-denied`）：
   * 兜底档下面不该藏着一件有确定归因的事。这里钉的是修完之后的结果。
   */
  it('可写运行里的沙箱拒绝带着 126 / 127 仍然计费', () => {
    for (const exitCode of NOT_INVOCABLE_EXIT_CODES) {
      expect(classifyToolFailure({ ok: false, code: 'sandbox-denied', exitCode, output: '' })).toBe(
        'ran-and-failed',
      );
    }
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

describe('两份预算各自记账', () => {
  it('超时不吃主预算：主预算只有 2，连撞 4 次超时也不因它终止', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'timeout');

    const result = await runAgentLoop({
      runId: 'run-timeout-not-main',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 4,
      maxToolFailures: 2,
      maxRetryableFailures: 10,
      input: userInput('跑个慢命令'),
    });

    expect(tool.inputs.length).toBe(4);
    expect(result.status).toBe('max_turns');
    expect(result.error).toBeUndefined();
  });

  it('但它自己那份预算照样会耗尽，且终止理由点名超时', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'timeout');

    const result = await runAgentLoop({
      runId: 'run-timeout-budget',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 50,
      maxRetryableFailures: 3,
      input: userInput('跑个慢命令'),
    });

    expect(result.steps).toBe(3);
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_FAILURE_BUDGET_EXHAUSTED');
    // 两档共用一个错误码，那就必须靠消息分得开——否则用户拿到的下一步建议有一半是错的。
    expect(result.error?.message).toContain('超时');
  });

  /*
   * **命令名写错不该把运行掐掉。** 这是那 12 次实测失败里占比最大的一种：
   * 脚本名记错、参数试错，读了结果就能改对，而它此前与真故障等价扣费。
   */
  it('退出码 127 的失败不进任何一份预算，运行照常跑到轮数上限', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = fakeTool({
      name: 'Probe',
      reply: { ok: false, code: 'command-failed', exitCode: 127, output: '命令没找着' },
    });

    const result = await runAgentLoop({
      runId: 'run-127',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      maxToolFailures: 2,
      maxRetryableFailures: 2,
      input: userInput('跑个命令'),
    });

    expect(tool.inputs.length).toBe(5);
    expect(result.status).toBe('max_turns');
    expect(result.error).toBeUndefined();
  });
});
