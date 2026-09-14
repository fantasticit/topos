/**
 * **子代理的失败预算由调用方给，不许悄悄退回库的缺省。**
 *
 * ## 这一格为什么比主运行那一格更要紧
 *
 * 实测事故的现场就是子代理：一个只读专家被要求把报告存进文件，用 shell 写被拒 →
 * 换语言运行时的文件 API 被拒 → 再换第三种写法……反复十几次，第 12 次撞满
 * `@topos/core` 的 `DEFAULT_MAX_TOOL_FAILURES`，**一份已经读完全书的摘要当垃圾丢掉**。
 *
 * 宿主把主运行的预算调大而这里不调，那次事故原样保留——而子代理这条路上丢掉的是
 * 一整段已经做完的工作，代价比主运行高。
 *
 * ## 为什么断配置对象就够（与 `child-language-section.test.ts` 不同）
 *
 * 那条用例要证明的是"装配之后的请求里真有那一节"，因此判据必须落到会话日志上——
 * 中间有三处能把那一节弄没且都不报错。这里要证明的只有一件事：**一格配置没有在
 * `...base` 展开里被吃掉**。它到了 `AgentConfig` 之后的那一段，由
 * `@topos/core` 的 `test/composition/agent-assembly.test.ts` 与
 * `test/loop/triage.test.ts` 守着，本包不重复它。
 */
import { describe, expect, it } from 'vitest';

import { childAgentConfig } from '@/child';
import type { ResolvedExpert } from '@/expert';
import type { AgentConfig } from '@topos/core';

const EXPERT = {
  name: 'researcher',
  description: '查资料',
  mode: 'read-only',
  tools: ['Read'],
} as unknown as ResolvedExpert;

const BASE = { modelName: 'test-model' } as unknown as AgentConfig;

describe('子代理的两份预算随配置传下去', () => {
  it('给了就传下去，一格都不落', () => {
    const config = childAgentConfig(BASE, EXPERT, {
      maxToolFailures: 200,
      maxRetryableFailures: 24,
    });

    expect(config.maxToolFailures).toBe(200);
    expect(config.maxRetryableFailures).toBe(24);
  });

  /*
   * **不给就是不给，不许编一个数。**
   *
   * 这里写 `undefined` 而不是某个缺省，是为了让"没装配"这件事一路暴露到 core，
   * 由那边那个明写着理由的库缺省接手。本包自己挑一个数的话，宿主调了预算却不生效，
   * 而没有任何一处会报错。
   */
  it('不给就缺席，本包不替宿主挑一个数', () => {
    const config = childAgentConfig(BASE, EXPERT, {});

    expect(config.maxToolFailures).toBeUndefined();
    expect(config.maxRetryableFailures).toBeUndefined();
  });
});
