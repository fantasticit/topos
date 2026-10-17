/**
 * **只读运行里，shell 那条路被拦下来时说的话必须与 `Write` / `Edit` 一致。**
 *
 * ## 它补的是哪一个缺口
 *
 * `sandbox-mode-gate.test.ts` 钉住的是文件工具那一侧：只读运行里 `Write` / `Edit`
 * 一律回 `read-only-mode`，措辞明说这是只读运行。
 * **走 shell 那条路完全绕过那道闸**——命令类工具刻意不理解命令意图
 * （`topos-sandbox` D1），拦住写入的是沙箱本身，而沙箱给的是一句
 * 「某个动作被拦下了」加一个非零退出码，落到模型眼里就是 `command-failed`。
 *
 * 实测后果：一个只读的派生运行被要求把报告存到文件，用 shell 的写命令被拒之后，
 * 判定「大概是路径不对 / 权限没配」，**换一种 API 再试**，反复 12 次烧光失败预算。
 *
 * ## 这里改的**不是**「拦不拦得住」，是「拦住之后模型读不读得懂」
 *
 * 一个字的命令文本分析都没有、也不该有。判据是两个**已有的结构化事实**的合取：
 *
 *  > 沙箱自己报告的 `denied` 判决 **且** 这次运行的模式不允许写。
 *
 * 两者都不是猜出来的：前者来自后端声明的拒绝方言（`exec/classify.ts`），
 * 后者来自已解析的策略。合取之外一律不动——可写运行里同样一条 `denied` 归
 * `sandbox-denied` 而不是只读那一档，因为那时它真的可能是别的原因
 * （网络、某个受限的系统调用）。
 *
 * ## 已知边界，如实记
 *
 * 沙箱**没能**拦住那次写入时（后端缺席、拒绝方言不匹配、或者边界被放宽），
 * 这里一个字都不会说——本文件守的是"拦住之后说人话"，不是"一定拦得住"。
 * 那一半靠的是系统提示词里那句「本次运行是只读的」
 * （`prompts/41-mode.md`，见 `test/composition/read-only-prompt.test.ts`）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBashTool } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('shell-read-only');
});

afterEach(() => {
  fixture.cleanup();
});

/** 替身后端声明的拒绝方言就是这一句（见 `support.ts` 的 `recordingSandbox`）。 */
const DENIAL = 'stub: denied\n';

function toolWithDenial() {
  const runner = scriptedRunner({ exitCode: 1, stderr: DENIAL });
  return createBashTool({
    requiredEnforcement: 'full',
    runner: runner.runner,
    sandbox: recordingSandbox(),
  });
}

describe('只读运行里 shell 被沙箱拦下', () => {
  it('回的是 read-only-mode，与 Write / Edit 同一个码', async () => {
    const result = await toolWithDenial().execute(
      { command: 'echo x > drafts/report.md' },
      { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode: 'read-only' } },
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
  });

  /**
   * **正文要说得出「这是运行的属性」。**
   *
   * 事故里模型换了十几种写法，正是因为它读到的是一句可以理解成"路径不对"的话。
   * 正文明说这是只读运行；「换路径、换工具、换 API 都无效」那条规则住在 41 节，
   * 回执不复述（见 `test/composition/read-only-prompt.test.ts`「只读回执不复述 41 节」）。
   */
  it('正文说得出这是只读运行', async () => {
    const result = await toolWithDenial().execute(
      { command: 'Set-Content drafts/report.md' },
      { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode: 'read-only' } },
    );

    expect(result.output).toContain('只读');
  });

  /** 退出码照旧带回来：加了一层解释，不许把原来的事实吃掉。 */
  it('退出码与两路输出一字不少地照旧带回', async () => {
    const runner = scriptedRunner({ exitCode: 1, stderr: DENIAL, stdout: '半截结果\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute(
      { command: 'whatever' },
      { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode: 'read-only' } },
    );

    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('半截结果');
    expect(result.output).toContain('stub: denied');
  });
});

describe('合取之外一律不动', () => {
  /**
   * **可写运行里同样一条 `denied` 不许被说成只读。**
   *
   * 少了这一条，实现完全可以退化成"只要沙箱拦下就说只读"——而可写运行里被拦下的
   * 那些动作（出网、某个受限的系统调用）与只读毫无关系，那时说"这次运行是只读的"
   * 是一句假话，模型会照着它去要一个根本不需要的权限。
   *
   * **码从 `command-failed` 改成 `sandbox-denied`，这是收紧不是放宽**：本条要守的
   * 「不说只读」一个字没变，而那次失败现在有一个属于自己的归因，不再躺在兜底档里
   * 让 `expectNonZero` 和退出码细化各拿走一块（`tools/types.ts` 那个码上有全文）。
   */
  it('可写运行里被沙箱拦下是 sandbox-denied，不说只读', async () => {
    const result = await toolWithDenial().execute({ command: 'curl 什么的' }, fixture.ctx);

    expect(result.code).toBe('sandbox-denied');
    expect(result.output).not.toContain('只读');
  });

  /**
   * **只读运行里普通的非零退出不该被说成只读。**
   *
   * 一次测试失败、一次编译报错在只读运行里同样是非零退出，把它们也归成
   * `read-only-mode` 的话，模型会去要写权限，而它真正该做的是去读那条报错。
   * 更糟的是死路刹车（`loop/failure.ts`）按码计数——三次红测试就会把运行掐掉。
   */
  it('只读运行里没有拒绝证据的普通失败仍是 command-failed', async () => {
    const runner = scriptedRunner({ exitCode: 1, stderr: '测试红了\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute(
      { command: 'run tests' },
      { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode: 'read-only' } },
    );

    expect(result.code).toBe('command-failed');
  });

  /** 只读运行里成功的命令一个字都不多说——读、查、列目录本来就该照常能用。 */
  it('只读运行里成功的命令照常成功', async () => {
    const runner = scriptedRunner({ exitCode: 0, stdout: '列目录结果\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute(
      { command: 'ls' },
      { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode: 'read-only' } },
    );

    expect(result.ok).toBe(true);
    expect(result.code).toBeUndefined();
  });
});
