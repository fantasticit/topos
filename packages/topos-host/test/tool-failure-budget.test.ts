/**
 * 失败预算的**宿主装配**。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TOOL_FAILURES` 是 12——**库的**保守缺省，不该改：
 * 任何嵌入方都继承它，而库不知道自己被装在什么场景里。但这个宿主此前只调了轮数
 * 没调它，后果是**一次 3000 轮的运行里只允许 12 次「命令真跑了但失败」**：
 * 编译报错、测试没过、路径试错、依赖装一半全记在这 12 次里。
 *
 * ## 为什么这里只扫源码，不跑行为
 *
 * 与命令行那一侧不同（那边有 `test/commands/tool-failure-budget.test.ts`，让模型
 * 连着失败十五次看它被不被掐断），桌面宿主的运行装配没有同等成本的行为夹具。
 * 退而求其次：**钉住那一格真的接上了**，以及两个数确实比库的缺省宽。
 *
 * 这条用例的弱点如实写在这里——它证明不了"接上的那个值真的生效了"，
 * 只证明"装配点没有把它落下"。透传那一段由 `@topos/core` 的
 * `test/composition/agent-assembly.test.ts` 与 `test/loop/triage.test.ts` 守着。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { DEFAULT_MAX_RETRYABLE_FAILURES, DEFAULT_MAX_TOOL_FAILURES } from '@topos/core';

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

  it('主运行的装配里那两格不是缺席', () => {
    const driver = sourceOf('run-driver.ts');

    expect(driver).toContain('maxToolFailures: DEFAULT_TOOL_FAILURE_BUDGET');
    expect(driver).toContain('maxRetryableFailures: DEFAULT_RETRYABLE_FAILURE_BUDGET');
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
