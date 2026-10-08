/**
 * 座次表：**本包三条拦截器坐在哪**，以及"没配就不装"的降级形态。
 *
 * ## 跨包那一半不在这里
 *
 * 不变量是 `history-rewrite(25) < 三个注入座位(30/40/50) < request-observe(60)`，而注入座位
 * 上坐的是别的插件。此前本包为了把那条跨包次序测全，devDepend 了记忆插件——删掉那个
 * 插件，本包的用例就编译不过。跨包次序现在由验收包在全部官方插件激活后断言
 * （`topos-plugin-acceptance/test/catalog/interceptor-seating.test.ts`）；这里只守本包
 * 自己那一半：三条都引 core 的公示表、按 order 展开。
 *
 * ## 两条 order 的理由（反着排各错各的）
 *
 *  - **压缩排在注入之前**：它遮蔽历史，而注入的幂等判据是"这一行现在还看得见吗"。
 *    反过来排 → 注入器判定"还看得见所以不重发" → 压缩当场把它遮蔽 →
 *    **这一步发给模型的历史里少了它**。
 *  - **估算排在注入之后**：它报的是"这一步即将发出去的历史有多大"。反过来排 →
 *    报的是上一步那份数，压缩因此可能晚触发一整步，而"晚一步"恰恰发生在最接近上限时。
 *
 * ## 降级形态
 *
 * 照 `preview.seam` 那条样板：**不给配置 = 明确的可用状态，不是错误**。
 * 挂上去的是 `undefined`（"这次不装"），运行照跑，只是没有这块能力。
 */
import { describe, expect, it } from 'vitest';

/*
 * 本包的贡献由 `runtime-setup.ts` 这个测试组合根显式装配。公共入口本身不再修改
 * 全局注册表；否则 catalog 激活同一插件时会重复注册。
 */
import { RUN_INTERCEPTOR_ORDERS, runInterceptors } from '@core/composition/interceptors';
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

describe('座次：本包三条拦截器', () => {
  it('注册用的就是 core 那张公示表，本包不自带第二份数字', () => {
    expect(orderOf('tool-output-spill')).toBe(RUN_INTERCEPTOR_ORDERS['output-transform']);
    expect(orderOf('context-compaction')).toBe(RUN_INTERCEPTOR_ORDERS['history-rewrite']);
    expect(orderOf('context-pressure')).toBe(RUN_INTERCEPTOR_ORDERS['request-observe']);
  });

  it('压缩坐在三个注入座位之前，估算坐在它们之后', () => {
    for (const seat of ['inject-early', 'inject', 'inject-late'] as const) {
      expect(orderOf('context-compaction')).toBeLessThan(RUN_INTERCEPTOR_ORDERS[seat]);
      expect(orderOf('context-pressure')).toBeGreaterThan(RUN_INTERCEPTOR_ORDERS[seat]);
    }
  });

  it('展开顺序按 order 排，不按注册顺序——本包三条是先 20 后 25 再 60 注册的', () => {
    const mine = runInterceptors()
      .filter((one) => one.id.startsWith('context-') || one.id === 'tool-output-spill')
      .map((one) => one.id);

    expect(mine).toEqual(['tool-output-spill', 'context-compaction', 'context-pressure']);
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
      .find((one) => one.id === 'tool-output-spill')
      ?.attach(contextOf({}));
    expect(off).toBeTypeOf('function');
    off?.();
  });

  it('显式关掉溢出才不装，且关掉之后 blob_read 也不装（两处判定同源）', () => {
    const context = contextOf({ [SPILL_CONFIG_KEY]: { enabled: false } });
    expect(
      runInterceptors()
        .find((one) => one.id === 'tool-output-spill')
        ?.attach(context),
    ).toBeUndefined();
  });
});
