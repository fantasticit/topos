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
import { FAILURE_GUIDANCE_EVENT, FAILURE_GUIDANCE_THRESHOLDS } from '@/session/failure-guidance';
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
 * **两份预算各判各的：一份的告急不许被另一份压着。**
 *
 * 这条用例连着被两轮评审推着变强：
 *
 *  1. 第一版共用一个档位游标，理由写着"与压力来自哪一份无关"。正文按预算分叉之后
 *     那句话失效，而共用的后果是：主预算先把游标推到底，之后超时预算涨到 87.5%
 *     一个字也发不出来。
 *  2. 改成各记各的游标、"发压力最大那一份"。独立评审用实验证伪了它，而且是在
 *     **生产配置**下（200 / 24）：超时那份比主预算紧 8.3 倍，于是只要运行里有零星
 *     超时，它的比例就长期更高、一直占着话筒，而真正会掐断运行的主预算**涨到
 *     192/200（96%）从头到尾没被提过一个字**。两次的成因不同，症状同构：
 *     一份预算的告急被结构性吞掉。
 *
 * 现在两份各判各的，没有"排第二"这回事。本用例用的序列在**两个旧实现下都会少发**：
 * 共用游标下少最后两条，"发压力最大"下少 `retryable` 的第一条（它的比例始终没压过
 * `tool` 的 6/8）。
 */
describe('两份预算各判各的档位', () => {
  it('主预算发完自己那两档之后，超时预算照样按自己的比例发满两档', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    /*
     * 前 6 次「命令跑了但失败」把主预算推到 6/8（两档发完），随后一路超时：
     * 超时那份在自己的 4/8 与 6/8 各发一条，第 8 次撞满终止。
     *
     * 关键在于**超时那份的比例从未压过 6/8**——"发压力最大那一份"的实现会把它
     * 的第一条整个吞掉。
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

    expect(guidance.map((item) => [item.budget, item.level, item.used])).toEqual([
      ['tool', 0, 4],
      ['tool', 1, 6],
      ['retryable', 0, 4],
      ['retryable', 1, 6],
    ]);
  });

  /*
   * **同一步两份同时首次过线时，两条都落，且顺序固定。**
   *
   * 这是"各判各的"最直接的后果，而它此前**一条用例都没有**——独立评审的变异
   * （把 `budgetsOf` 的顺序颠倒）实测 0 红。三件事一起钉：两条都落、主预算那条在前、
   * 一次运行的总量封顶在「档位数 × 预算份数」。
   *
   * 一步里并行两次调用、一次命令失败一次超时，两份的计数因此同步推进。
   */
  it('一步内两份同时过线就落两条，主预算那条在前', async () => {
    fixture = await makeLoopFixture([
      toolStep([
        { callId: 'a', name: 'Bad' },
        { callId: 'b', name: 'Slow' },
      ]),
    ]);
    const bad = fakeTool({
      name: 'Bad',
      reply: { ok: false, code: 'command-failed', output: '失败' },
    });
    const slow = fakeTool({ name: 'Slow', reply: { ok: false, code: 'timeout', output: '超时' } });

    await runAgentLoop({
      runId: 'run-parallel',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [bad, slow],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 4,
      maxRetryableFailures: 4,
      input: userInput('并行跑两件事'),
    });

    const guidance = guidanceOf(await fixture.records());

    // 第 2 步两份同时到 2/4（过半），第 3 步同时到 3/4（过四分之三）。
    expect(guidance.map((item) => [item.budget, item.level])).toEqual([
      ['tool', 0],
      ['retryable', 0],
      ['tool', 1],
      ['retryable', 1],
    ]);
    // 总量封顶：两档 × 两份，一条不多。
    expect(guidance.length).toBe(FAILURE_GUIDANCE_THRESHOLDS.length * 2);
  });

  /*
   * **提醒排在预算判定之后，撞满那一步不再发。**
   *
   * 运行那时已经停了，提醒模型永远读不到，发它只是往日志里多塞一段没有读者的文本。
   * 这条规矩此前只写在注释里：独立评审把 `guide()` 挪到 `spendBudgets` 之前、
   * 以及挪到它之后无条件执行，**两次变异都是 0 红**。
   */
  it('撞满预算的那一步不再落提醒', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-exhausted',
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

    const records = await fixture.records();

    /*
     * 预算是 2：第 1 次失败到 50%（第一档阈值），第 2 次撞满。
     *
     * **只断 `[level, used]` 分辨不出这件事**——把 `guide` 挪到判定之前，提醒会晚一步
     * 发出，而它携带的 `used` 在触发那一刻仍是 1，两种顺序的载荷逐字相同。
     * （独立评审正是这么指出来的，而我补的第一版用例又踩了同一个坑。）
     *
     * 有区分力的是**它在日志里的位置**：排在判定之后时，提醒落在第 1 步的工具结果与
     * 第 2 步的工具结果**之间**；排在判定之前时，它会掉到第 2 步的工具结果后面。
     */
    const guidanceAt = records.findIndex(
      (event) => event.type === 'extension' && event.extType === FAILURE_GUIDANCE_EVENT,
    );
    const resultsAt = records.flatMap((event, index) =>
      event.type === 'tool.result' ? [index] : [],
    );

    expect(guidanceOf(records).map((item) => [item.level, item.used])).toEqual([[0, 1]]);
    expect(resultsAt.length).toBe(2);
    expect(guidanceAt).toBeGreaterThan(resultsAt[0] ?? -1);
    expect(guidanceAt).toBeLessThan(resultsAt[1] ?? -1);
  });

  /*
   * **证据行按预算过滤。**
   *
   * 不过滤时实测落地过一段自相矛盾的上下文：抬头说超时、证据里三分之二是
   * `command-failed`、正文断言"这条路没跑完"。矛盾是正文分叉之后才出现的——
   * 分叉前正文不声称失败性质，错码只是噪声。
   *
   * **两类必须交替**，这是这条用例唯一有区分力的构造：第一版写成"先六次命令失败、
   * 再一路超时"，提醒发出时最近三次恰好全是同类，**过不过滤结果一样**——
   * 取消过滤的变异当场 0 红，而我以为它有牙。
   */
  it('提醒里的错误码只来自它自己那一份预算', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    // 奇数次命令失败、偶数次超时：任何一条提醒发出时，最近三次都混着两类。
    const tool = fakeTool({
      name: 'Probe',
      reply: (call) =>
        call % 2 === 1
          ? { ok: false, code: 'command-failed', output: '失败' }
          : { ok: false, code: 'timeout', output: '超时' },
    });

    await runAgentLoop({
      runId: 'run-codes',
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
    const byBudget = {
      tool: guidance.filter((item) => item.budget === 'tool'),
      retryable: guidance.filter((item) => item.budget === 'retryable'),
    };

    // 两份都发过，否则下面的循环是空头支票。
    expect(byBudget.tool.length).toBeGreaterThan(0);
    expect(byBudget.retryable.length).toBeGreaterThan(0);
    for (const item of byBudget.tool) {
      expect(item.text).toContain('command-failed');
      expect(item.text).not.toContain('timeout');
    }
    for (const item of byBudget.retryable) {
      expect(item.text).toContain('timeout');
      expect(item.text).not.toContain('command-failed');
    }
  });
});
