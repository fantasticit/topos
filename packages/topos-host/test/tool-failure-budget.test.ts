/**
 * 失败预算的**宿主装配**。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TOOL_FAILURES` 是 12——**库的**保守缺省，不该改：
 * 任何嵌入方都继承它，而库不知道自己被装在什么场景里。但这个宿主此前只调了轮数
 * 没调它，后果是**一次 3000 轮的运行里只允许 12 次「命令真跑了但失败」**：
 * 编译报错、测试没过、路径试错、依赖装一半全记在这 12 次里。
 *
 * ## 这里为什么不跑行为，以及它换来了什么
 *
 * 命令行那侧有行为夹具（`@topos/cli` 的 `test/commands/tool-failure-budget.test.ts`
 * 让模型连着失败十五次，看它被不被掐断）；桌面宿主的运行装配没有同等成本的对应物。
 *
 * 退而求其次的判据分两层，**两层都是独立评审的变异逼出来的**：
 *
 *  1. **断 `RUN_BUDGETS` 这个对象本身**。第一版只对源码 grep 那串字面量，而它出现在
 *     常量定义里、装配点写的是 `...RUN_BUDGETS`——把两份失败预算挪进一个没人用的
 *     常量（字面量原样保留），1693 条全绿，桌面端的失败预算可以整根断掉而无人吭声。
 *  2. **再断装配点确实展开了它**。只断对象不断展开，删掉 `...RUN_BUDGETS` 那一行
 *     同样无人吭声。
 *
 * 剩下的缺口如实记：这两层合起来证明的是"装配点拿到了这三个数"，
 * **证明不了它们在一次真实运行里生效**。那一段由 `@topos/core` 的
 * `test/composition/agent-assembly.test.ts`（配置真的到得了循环，预算设成 1 就第一次
 * 失败即终止）与 `test/loop/triage.test.ts`（循环按它记账）守着。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { DEFAULT_MAX_RETRYABLE_FAILURES, DEFAULT_MAX_TOOL_FAILURES } from '@topos/core';

import { RUN_BUDGETS } from '@/run-driver.js';
import { DEFAULT_RETRYABLE_FAILURE_BUDGET, DEFAULT_TOOL_FAILURE_BUDGET } from '@/run-wiring.js';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');

function sourceOf(name: string): string {
  return readFileSync(path.join(srcDir, name), 'utf8');
}

describe('桌面宿主显式装配失败预算', () => {
  it('两份预算都比库的保守缺省宽——不宽的话这次装配等于没做', () => {
    expect(DEFAULT_TOOL_FAILURE_BUDGET).toBeGreaterThan(DEFAULT_MAX_TOOL_FAILURES);
    expect(DEFAULT_RETRYABLE_FAILURE_BUDGET).toBeGreaterThan(DEFAULT_MAX_RETRYABLE_FAILURES);
  });

  /*
   * **超时那一档必须比主预算紧。**
   *
   * 它计的是墙钟：命令工具的缺省超时是两分钟，放得和主预算一样宽，用户看到的就是
   * 一次长达数小时的无声运行。
   */
  it('超时那一档比主预算紧', () => {
    expect(DEFAULT_RETRYABLE_FAILURE_BUDGET).toBeLessThan(DEFAULT_TOOL_FAILURE_BUDGET);
  });

  /*
   * **三格一起断，且断的是对象不是源码文本。**
   *
   * 少断哪一格，哪一格就能被悄悄挪走——这不是假设，是实测：第一版只 grep 源码，
   * 把两份失败预算移出这个常量之后 1693 条一条没红。
   */
  it('主运行的三份预算齐全，一格都不缺', () => {
    expect(RUN_BUDGETS).toEqual({
      maxTurns: 3000,
      maxToolFailures: DEFAULT_TOOL_FAILURE_BUDGET,
      maxRetryableFailures: DEFAULT_RETRYABLE_FAILURE_BUDGET,
    });
  });

  it('而且装配点真的把它展开了进去', () => {
    expect(sourceOf('run-driver.ts')).toContain('...RUN_BUDGETS');
  });

  /*
   * **子代理那一处比主运行更要紧。**
   *
   * 实测事故的现场就是子代理：一个只读专家换了十几种写法去写文件，第 12 次撞满
   * 库的缺省预算，一份已经做完的摘要当垃圾丢掉。主运行调大了而这里不调，
   * 那次事故原样保留——而它正是这次改动要修的那一条。
   */
  it('派生运行（子代理）的装配里那两格同样不是缺席', () => {
    const wiring = sourceOf('run-wiring.ts');

    expect(wiring).toContain('maxToolFailures: DEFAULT_TOOL_FAILURE_BUDGET');
    expect(wiring).toContain('maxRetryableFailures: DEFAULT_RETRYABLE_FAILURE_BUDGET');
  });
});
