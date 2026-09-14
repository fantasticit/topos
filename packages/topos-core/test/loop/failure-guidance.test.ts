/**
 * **失败预算不再是一道对模型不透明的闸。**
 *
 * 此前模型看到的只是一条条工具错误，不知道有计数器在走，于是"换个写法再试一次"
 * 在每一步的局部看来都划算——直到运行被急停，而此刻它往往一个结论都没交出来。
 *
 * 这组用例钉的是三件事：
 *
 *  1. 过线时**确实往日志里落了一条模型可见的提醒**（落不进日志 = 模型看不见 = 等于没做）；
 *  2. 两档说的是**两件不同的事**，且同一档不重复发；
 *  3. 提醒的正文**逐字在事件里**——D3 那条机检在 `test/session/model-visible.test.ts`，
 *     这里只钉"它确实被生产出来了"。
 *
 * 正文本身说了什么（数字、两档的差别、越界）归 `test/session/failure-guidance.test.ts`
 * ——被测的源文件在 `src/session/`，测试目录镜像 `src/`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import { FAILURE_GUIDANCE_EVENT } from '@/session/failure-guidance';
import type { SessionEvent } from '@/session/types';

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

const ALWAYS_CALLS_PROBE = [toolStep([{ callId: 'c1', name: 'Probe', input: { n: 1 } }])];

interface GuidanceRecord {
  readonly text: string;
  readonly used: number;
  readonly limit: number;
  readonly level: number;
  readonly budget: string;
}

function guidanceOf(records: readonly SessionEvent[]): GuidanceRecord[] {
  return records
    .filter(
      (record): record is Extract<SessionEvent, { type: 'extension' }> =>
        record.type === 'extension' && record.extType === FAILURE_GUIDANCE_EVENT,
    )
    .map((record) => record.payload as unknown as GuidanceRecord);
}

describe('失败预算过线时向模型注入自救提醒', () => {
  it('过半落一条、四分之三再落一条，而且两条说的不是同一件事', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-guide',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 8,
      input: userInput('跑个命令'),
    });

    const guidance = guidanceOf(await fixture.records());

    // 8 次预算：第 4 次过半、第 6 次过四分之三、第 8 次撞满（撞满那次不再发）。
    expect(guidance.map((item) => [item.level, item.used])).toEqual([
      [0, 4],
      [1, 6],
    ]);
    expect(guidance[0]?.text).not.toBe(guidance[1]?.text);
    expect(new Set(guidance.map((item) => item.limit))).toEqual(new Set([8]));
  });

  it('同一档只发一次：第五次、第六次失败不会再重复第一档那条', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-once',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 20,
      input: userInput('跑个命令'),
    });

    const levels = guidanceOf(await fixture.records()).map((item) => item.level);

    // 跑满 20 轮撞上轮数上限，期间失败 20 次——两档各一条，一条不多。
    expect(levels).toEqual([0, 1]);
  });

  /*
   * **不计预算的那一类失败一条提醒都不该触发。**
   *
   * 第四类（`invalid-call`）的整个前提是"模型读了结果就能改对"，正是我们希望它多试
   * 几次的地方。因为它认真纠错就冲它喊"你快撞墙了"，与当初决定不给这一类计费的理由
   * 直接冲突。
   */
  it('不计预算的失败一条提醒都不触发', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'no-match');

    await runAgentLoop({
      runId: 'run-invalid',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 8,
      maxToolFailures: 4,
      input: userInput('改个文件'),
    });

    expect(tool.inputs.length).toBe(8);
    expect(guidanceOf(await fixture.records())).toEqual([]);
  });

  /*
   * **提醒必须进模型历史，不能只躺在日志里。**
   *
   * 「模型可见即已记录」这条纪律只管一个方向（模型看见的必须记过），它管不了反方向
   * ——一条记了却投影不出去的事件，日志里看着齐全，而模型一个字都读不到。
   */
  it('落进去的提醒确实到达了模型：下一次请求里逐字带着它的正文', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-reaches',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 8,
      input: userInput('跑个命令'),
    });

    const first = guidanceOf(await fixture.records())[0];
    const sent = JSON.stringify(fixture.transport.requests);

    expect(first).toBeDefined();
    expect(sent).toContain(JSON.stringify(first?.text).slice(1, -1));
  });
});

describe('两份预算都会触发提醒', () => {
  /*
   * **这一条是独立评审逼出来的。**
   *
   * `guide()` 原本只读主预算，于是一次**纯超时**的运行在主预算上永远是 0/N，
   * 到被重试预算掐断为止一个字的提醒都收不到——而 D8 的整条论证就是
   * "刹车必须对被它刹住的那一方可见"。两把尺子，两把都要说话。
   */
  it('一次纯超时的运行同样收得到，且抬头说的是超时那一档', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'timeout');

    await runAgentLoop({
      runId: 'run-timeout-guide',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      // 主预算宽到本次运行根本够不着，压力只可能来自超时那一份。
      maxToolFailures: 500,
      maxRetryableFailures: 8,
      input: userInput('跑个慢命令'),
    });

    const guidance = guidanceOf(await fixture.records());

    expect(guidance.map((item) => [item.level, item.used])).toEqual([
      [0, 4],
      [1, 6],
    ]);
    expect(new Set(guidance.map((item) => item.budget))).toEqual(new Set(['retryable']));
    expect(new Set(guidance.map((item) => item.limit))).toEqual(new Set([8]));
  });

  /*
   * **压力更大的那一份说话。** 两份都在走时，只盯其中一份会让另一份的告急被盖住。
   */
  it('两份都在走时，报的是比例更高的那一份', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'timeout');

    await runAgentLoop({
      runId: 'run-both',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 6,
      maxToolFailures: 100,
      maxRetryableFailures: 8,
      input: userInput('跑个慢命令'),
    });

    const first = guidanceOf(await fixture.records())[0];

    expect(first?.budget).toBe('retryable');
  });
});

/**
 * **两份预算各记各的档位游标。**
 *
 * 第一版共用一个，理由写着"两档说的是停下诊断与交付，与压力来自哪一份无关"。
 * 提醒正文按预算分叉之后那句话当场失效——两份的诊断建议现在是两套不同的话，
 * 而共用游标有一个实打实的后果：主预算先把游标推到底，之后超时预算涨到 87.5%，
 * **一个字都发不出来**。那正是这一节当初要修的 bug 的镜像形态。
 */
describe('两份预算的档位互不吞没', () => {
  it('主预算已经把自己那两档发完，超时预算后来告急照样发得出来', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    /*
     * 前 6 次「命令跑了但失败」把主预算推到 6/8（越过四分之三，那一份的两档发完），
     * 随后一路超时。第 7 次超时时 7/8 的比例首次压过 6/8，轮到超时那份说话。
     */
    const tool = fakeTool({
      name: 'Probe',
      reply: (call) =>
        call <= 6
          ? { ok: false, code: 'command-failed', output: '失败' }
          : { ok: false, code: 'timeout', output: '超时' },
    });

    await runAgentLoop({
      runId: 'run-two-cursors',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 8,
      maxRetryableFailures: 8,
      input: userInput('跑一串命令'),
    });

    const guidance = guidanceOf(await fixture.records());

    /*
     * 共用一个游标的话，第三条根本不会出现：主预算已经把游标推到档位表末尾，
     * 超时那份走到 `while` 之前就早退了。
     */
    expect(guidance.map((item) => [item.budget, item.level, item.used])).toEqual([
      ['tool', 0, 4],
      ['tool', 1, 6],
      ['retryable', 1, 7],
    ]);
  });
});
