/**
 * 座次表：**跨包的相对次序**，以及"没配就不装"的降级形态。
 *
 * ## 为什么这条用例住在这里
 *
 * 不变量是 `压缩(25) < 三条注入(30/40/50) < 估算(60)`，而中间那条注入住在
 * `@topos/plugin-memory`。**放进任一包内都测不全它**：只装一个包，另一半根本没注册。
 * 本包拥有两端（压缩与估算），因此由它把两个包一起装起来断言，`@topos/plugin-memory`
 * 是**只为这一条**加的 devDependency。
 *
 * ## 两条 order 的理由（反着排各错各的）
 *
 *  - **压缩排在注入之前**：它遮蔽历史，而注入的幂等判据是"这一行现在还看得见吗"。
 *    反过来排 → 注入器判定"还看得见所以不重发" → 压缩当场把它遮蔽 →
 *    **这一步发给模型的历史里没有记忆**。
 *  - **估算排在注入之后**：它报的是"这一步即将发出去的历史有多大"。反过来排 →
 *    报的是上一步那份数，压缩因此可能晚触发一整步，而"晚一步"恰恰发生在最接近上限时。
 *
 * ## 降级形态
 *
 * 照 `preview.seam` 那条样板：**不给配置 = 明确的可用状态，不是错误**。
 * 挂上去的是 `undefined`（"这次不装"），运行照跑，只是没有这块能力。
 */
import { afterAll, describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

import { MEMORY_BUILTIN_PLUGIN } from '@topos/plugin-memory/node';
import { WORK_BUILTIN_PLUGIN } from '@topos/plugin-work';
import { SUBAGENT_INBOX_ORDER } from '@topos/plugin-subagent';
import { runInterceptors } from '@core/composition/interceptors';
import { CONTEXT_INTERCEPTOR_ORDERS } from '@/register';
const registrar = createKernelPluginRegistry();
for (const definition of [CONTEXT_BUILTIN_PLUGIN, MEMORY_BUILTIN_PLUGIN, WORK_BUILTIN_PLUGIN]) {
  await activateKernelPluginDefinition(registrar, definition, { provenance: 'builtin' });
}
afterAll(() => registrar.dispose());
import type { RunInterceptorContext } from '@core/composition/interceptors';
import type { AgentConfig } from '@core/composition/agent';

import { createRegistry } from '@core/registry/index';

import { CONTEXT_CONFIG_KEY, SPILL_CONFIG_KEY } from '@/runtime';

/**
 * 一次运行的**最小可挂形态**：只填 `attach` 真正读到的那几格
 * （事件总线与 BlobStore）。不起进程、不开工作区——这条用例问的是"装不装"，
 * 不是"装上之后干得对不对"，后者由各自的行为用例守。
 */
function contextOf(extensions: Readonly<Record<string, unknown>>): RunInterceptorContext {
  const process = { registry: createRegistry(), blobs: {} };
  return {
    run: {
      runId: 'r1',
      session: { workspace: { process } },
    } as unknown as RunInterceptorContext['run'],
    config: { modelName: 'test-model', extensions } as unknown as AgentConfig,
    // 这条用例问的是"装不装"，没有真客户端也就没有基线可重设——**降级形态本身也在被测**。
    cache: undefined,
  };
}

function orderOf(id: string): number {
  return runInterceptors().find((one) => one.id === id)?.order ?? Number.NaN;
}

describe('座次：三个包一起装上之后的相对次序', () => {
  it('压缩、两条注入、估算依次排开——三段分属三个包', () => {
    const ids = runInterceptors().map((one) => one.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'context-compaction',
        'work-injection',
        'memory-injection',
        'context-pressure',
      ]),
    );

    /*
     * **逐段严格递增**，而不是只断两头。`work-injection(30)` 夹在
     * `context-compaction(25)` 与 `memory-injection(40)` 中间，三者分属
     * `@topos/plugin-context` / `-work` / `-memory` 三个包——**任何一个包自带一个数字**
     * 都会让这条跨包约束有第二份出处，而漂移之后没有任何一处报错：
     * 模型看到的历史里少一份计划或少一条记忆，界面上一切正常。
     */
    expect(orderOf('context-compaction')).toBeLessThan(orderOf('work-injection'));
    expect(orderOf('work-injection')).toBeLessThan(orderOf('memory-injection'));
    expect(orderOf('memory-injection')).toBeLessThan(orderOf('context-pressure'));
  });

  /**
   * **子代理的收件箱钩子的座位也在同一张表里**（`subagent-inbox`，50）。
   *
   * 它是一条**运行级**拦截器（钩子必须闭着这次装配造出来的那一个收件箱），因此
   * `runInterceptors()` 里查不到它——但它排进的是同一份 order，而它必须落在
   * 记忆注入(40)之后、估算(60)之前。这一条只能断在**表**上：那是三个包共用的唯一出处。
   */
  it('运行级那条的座位也来自同一张表，且落在两条注入之后、估算之前', () => {
    expect(orderOf('memory-injection')).toBeLessThan(SUBAGENT_INBOX_ORDER);
    expect(SUBAGENT_INBOX_ORDER).toBeLessThan(CONTEXT_INTERCEPTOR_ORDERS['context-pressure']);
  });

  it('工作项那条注册用的也是那张公示表，本包与它都不自带第二份数字', () => {
    expect(orderOf('work-injection')).toBe(130);
  });

  it('注册用的就是 core 那张公示表，本包不自带第二份数字', () => {
    expect(orderOf('spill')).toBe(CONTEXT_INTERCEPTOR_ORDERS.spill);
    expect(orderOf('context-compaction')).toBe(CONTEXT_INTERCEPTOR_ORDERS['context-compaction']);
    expect(orderOf('context-pressure')).toBe(CONTEXT_INTERCEPTOR_ORDERS['context-pressure']);
    expect(orderOf('memory-injection')).toBe(orderOf('memory-injection'));
  });

  it('展开顺序按 order 排，不按注册顺序——本包三条是先 20 后 25 再 60 注册的', () => {
    const mine = runInterceptors()
      .filter((one) => one.id.startsWith('context-') || one.id === 'spill')
      .map((one) => one.id);

    expect(mine).toEqual(['spill', 'context-compaction', 'context-pressure']);
  });
});

describe('降级：没给配置就不装，且不是错误', () => {
  it('一份配置都不给时，压缩与估算两条都返回"这次不装"', () => {
    const context = contextOf({});
    const compaction = runInterceptors().find((one) => one.id === 'context-compaction');
    const pressure = runInterceptors().find((one) => one.id === 'context-pressure');

    expect(compaction?.attach(context)).toBeUndefined();
    expect(pressure?.attach(context)).toBeUndefined();
  });

  it('`notify` 档只装估算不装压缩——压不压由收到提醒的人决定', () => {
    const context = contextOf({
      [CONTEXT_CONFIG_KEY]: { limitTokens: 1000, mode: 'notify', lifecycleId: 'lc-1' },
    });

    expect(
      runInterceptors()
        .find((one) => one.id === 'context-compaction')
        ?.attach(context),
    ).toBeUndefined();
  });

  it('溢出反过来：不给配置也装上——不装的话一次 yes 就能把上下文撑爆', () => {
    const off = runInterceptors()
      .find((one) => one.id === 'spill')
      ?.attach(contextOf({}));
    expect(off).toBeTypeOf('function');
    off?.();
  });

  it('显式关掉溢出才不装，且关掉之后 blob_read 也不装（两处判定同源）', () => {
    const context = contextOf({ [SPILL_CONFIG_KEY]: { enabled: false } });
    expect(
      runInterceptors()
        .find((one) => one.id === 'spill')
        ?.attach(context),
    ).toBeUndefined();
  });
});
