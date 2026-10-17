/**
 * **同一堵墙撞第三次就停**：运行固定属性类失败的死路刹车（`loop/failure.ts`）。
 *
 * ## 它补的是哪一次实测事故
 *
 * 一个只读的派生运行被要求把报告写进文件。它先用 shell 的写命令，被拒；换 .NET 的文件
 * API，被拒；再换第三种写法……**反复 12 次**，正好撞满失败预算的缺省值
 * （`DEFAULT_MAX_TOOL_FAILURES = 12`）才被掐掉。刹车是响了，只是响得太贵：
 * 12 次失败等于 12 次完整的模型请求，而每一次的答案在第一次就已经确定。
 *
 * ## 为什么不是改分类，而是加一道独立的刹车
 *
 * `read-only-mode` 的分类**一个字都不改**，仍是 `ran-and-failed`——原裁决守的东西
 * 逐条仍然成立（见 `failure.ts` 里那段注释）：
 *
 *  - 归 `never-ran` 会让**第一次**伸手就整轮收场，惩罚远超过错；
 *  - 归 `invalid-call` 会让它**永远不计预算**，那才是真正的无限重试。
 *
 * 新增的这道闸只管**重复**：同一个「运行固定属性」码累计到上限即终止。前两次的行为
 * 与从前逐字相同，第三次之后不再是"模型在合理试错"，而是在一条答案恒定的路上烧钱。
 *
 * ## 判据全部落在模型/宿主看得见的那一层
 *
 * 终态的 `error.code` 与 `error.message` 里点名那个失败码——`TOOL_FAILURE_BUDGET_EXHAUSTED`
 * 说的是"失败了很多次"，而这一档说的是"这条路是死的"，两句话的下一步完全不同。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_MAX_RUN_FIXED_FAILURES,
  RUN_FIXED_FAILURE_CODES,
  isRunFixedFailure,
} from '@/loop/failure';
import { runAgentLoop } from '@/loop/run';

import {
  failingTool,
  makeLoopFixture,
  textStep,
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
const ALWAYS_WRITES = [toolStep([{ callId: 'c1', name: 'Write', input: { path: 'a' } }])];

describe('运行固定属性类失败：名单本身', () => {
  /**
   * **名单是"这次运行里答案恒定"，不是"失败得比较惨"。**
   *
   * `read-only-mode` 落进来的理由只有一条：只读是**这次运行的属性**，
   * 与入参无关——换路径、换 scope、换工具、换一门语言的文件 API，答案逐字相同。
   * `command-failed` 不在名单里：一条编译失败的命令改对之后就过了。
   * `no-match` 也不在：换个匹配串就成，那正是第三类"读了结果就能改对"。
   */
  it('只收「同一次运行里答案恒定」的码，不收模型改得对的那些', () => {
    expect([...RUN_FIXED_FAILURE_CODES]).toEqual(['read-only-mode']);
    expect(isRunFixedFailure('read-only-mode')).toBe(true);
    expect(isRunFixedFailure('command-failed')).toBe(false);
    expect(isRunFixedFailure('no-match')).toBe(false);
    expect(isRunFixedFailure(undefined)).toBe(false);
  });

  /** 上限必须**远小于**失败预算，否则这道闸永远轮不到它响。 */
  it('死路上限严格小于失败预算的缺省值，否则它一次都不会先响', async () => {
    const { DEFAULT_MAX_TOOL_FAILURES } = await import('@/loop/types');

    expect(DEFAULT_MAX_RUN_FIXED_FAILURES).toBeLessThan(DEFAULT_MAX_TOOL_FAILURES);
  });
});

describe('同一堵墙撞满上限即终止', () => {
  it('只读运行里反复试写，撞满上限就停，且远在失败预算之前', async () => {
    fixture = await makeLoopFixture(ALWAYS_WRITES);
    const tool = failingTool('Write', 'read-only-mode');

    const result = await runAgentLoop({
      runId: 'run-dead-end',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 30,
      // 缺省预算是 12——那正是事故里烧掉的次数。这一档必须在它之前响。
      maxToolFailures: 12,
      input: userInput('把报告写进 drafts/'),
    });

    expect(tool.inputs.length).toBe(DEFAULT_MAX_RUN_FIXED_FAILURES);
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_FAILURE_DEAD_END');
    // 终态要点名是哪条路死了：宿主与用户据此才知道该去把这次运行改成可写。
    expect(result.error?.message).toContain('read-only-mode');
  });

  /**
   * **前两次一字未变**——这条守的正是原裁决："只读会话里模型完全可以继续干只读的活，
   * 因为它伸手摸了一次写工具就把整轮掐掉，惩罚远超过错。"
   *
   * 脚本是"试写两次，然后说完收尾"：新刹车若把上限收到 2 或改成一次即死，这条当场红。
   */
  it('试了两次之后改去干只读的活，这次运行照常正常收尾', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Write', input: { path: 'a' } }]),
      toolStep([{ callId: 'c2', name: 'Write', input: { path: 'b' } }]),
      textStep('写不了，结论直接给在这里。'),
    ]);
    const tool = failingTool('Write', 'read-only-mode');

    const result = await runAgentLoop({
      runId: 'run-two-tries',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 30,
      maxToolFailures: 12,
      input: userInput('把报告写进 drafts/'),
    });

    expect(tool.inputs.length).toBe(2);
    expect(result.status).toBe('ok');
    expect(result.error).toBeUndefined();
  });

  /**
   * **对比组：不在名单里的码不受这道闸影响。**
   *
   * 少了它，"死路刹车"与"把失败预算调小"就分辨不出来——而两者的区别正是这次改动的
   * 全部内容：一条编译失败的命令改对之后就过了，不该因为连着红了三次就被判死路。
   */
  it('command-failed 连撞三次照旧继续，只受失败预算管', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Probe' }])]);
    const tool = failingTool('Probe', 'command-failed');

    const result = await runAgentLoop({
      runId: 'run-not-dead-end',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 30,
      maxToolFailures: 8,
      input: userInput('跑个命令'),
    });

    expect(tool.inputs.length).toBe(8);
    expect(result.error?.code).toBe('TOOL_FAILURE_BUDGET_EXHAUSTED');
  });
});
