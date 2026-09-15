/**
 * 命令行宿主**给子代理**装的失败预算。
 *
 * ## 为什么单立一条，而不是靠隔壁那条行为用例
 *
 * `tool-failure-budget.test.ts` 让模型连着失败十五次，证明的是**主运行**那一格接上了。
 * 子代理走的是另一条装配路径（`runtime-plugin-wiring.ts` 里那份 `subagent` 配置），
 * 两条互不覆盖——独立评审的变异实测：把子代理那两格整段删掉，`@topos/cli` 1202 条
 * **全绿**。
 *
 * 而子代理恰恰是这次改动要修的那个现场：一个只读专家换了十几种写法去写文件，
 * 第 12 次撞满库的缺省预算，一份已经读完全书的摘要当垃圾丢掉。主运行调大了
 * 而这里不调，那次事故原样保留。
 *
 * ## 判据的层次与它的缺口
 *
 * 这里只扫源码，证明的是"装配点没把那两格落下"。子代理起一次真运行的夹具在本包
 * 不存在（那要一整条派发链），因此**证明不了它们在一次真实的派生运行里生效**。
 * 那一段分别由 `@topos/plugin-subagent` 的 `test/child-failure-budget.test.ts`
 * （配置从 `SubagentSuiteConfig` 传到 `AgentConfig`）与 `@topos/core` 的
 * `test/composition/agent-assembly.test.ts`（`AgentConfig` 真的到得了循环）接住。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RETRYABLE_FAILURE_BUDGET,
  DEFAULT_TOOL_FAILURE_BUDGET,
} from '@/commands/runtime-options.js';

const wiringSource = readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/commands/runtime-plugin-wiring.ts',
  ),
  'utf8',
);

describe('命令行宿主给子代理装的失败预算', () => {
  it('两格都在派生运行的装配里，一格都不缺', () => {
    expect(wiringSource).toContain('maxToolFailures: DEFAULT_TOOL_FAILURE_BUDGET');
    expect(wiringSource).toContain('maxRetryableFailures: DEFAULT_RETRYABLE_FAILURE_BUDGET');
  });

  /*
   * **子代理与主运行吃同一个数。**
   *
   * 各写一个字面量的那天，两处会对"愿意让一次运行失败多少次"给出不同答案，
   * 而不一致没有任何一处会报错——派出去的专家在主运行还宽着的时候先被掐掉。
   */
  it('与主运行是同一份常量，不是各写一个数', () => {
    expect(DEFAULT_TOOL_FAILURE_BUDGET).toBeGreaterThan(0);
    expect(DEFAULT_RETRYABLE_FAILURE_BUDGET).toBeGreaterThan(0);
    expect(DEFAULT_RETRYABLE_FAILURE_BUDGET).toBeLessThan(DEFAULT_TOOL_FAILURE_BUDGET);
    // 装配点引的就是这两个名字（上面那条断言），因此同一份常量这件事在结构上成立。
    expect(wiringSource).toContain("from './runtime-options.js'");
  });
});
