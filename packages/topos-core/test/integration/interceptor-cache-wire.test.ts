import { afterEach, describe, expect, it } from 'vitest';

import type { RunInterceptorContext } from '@/composition/interceptors';
import { registerRunInterceptor } from '@/composition/interceptors';
import type { CacheBaseline } from '@/model/index';
import type { Disposer } from '@/registry/disposer';

import { textStep, userInput } from '../loop/support';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

/**
 * **Wire：本次运行的缓存基线真的递到了拦截器手上。**
 *
 * 这条线断掉不会有任何东西报错，但会以一个非常难查的形态咬人：改写历史前部的那条
 * 拦截器（自动压缩住在 `@topos/plugin-context`）拿不到基线 → 压完没人认账 →
 * **压缩之后的第一次模型调用撞 `MODEL_CACHE_PREFIX_MUTATED` 当场死**，而那个码
 * 归 `fatal`，一次都不重试。现象是"对话一长，自动压缩每触发一次就炸一次"。
 *
 * 判据落在**同一性**上，不落在"不是 undefined"上：后者被 `cache: {}` 之类的
 * 假货糊弄得过去，而真正要钉的是「递下去的是 `agent.model` 那一个客户端的基线」
 * ——压缩要重设的正是它，随手新造一个来满足类型只会让 bug 原样活着。
 *
 * core 自己一条改写历史的拦截器都没有（全部外置），所以样本用一条当场造的探针。
 */
let fixture: AgentFixture | undefined;
let unregister: Disposer | undefined;

afterEach(async () => {
  unregister?.();
  unregister = undefined;
  await fixture?.cleanup();
  fixture = undefined;
});

describe('拦截器上下文的缓存基线', () => {
  it('装配 agent 时把本次运行那个模型客户端的基线递给拦截器', async () => {
    const seen: (CacheBaseline | undefined)[] = [];
    unregister = registerRunInterceptor({
      id: 'topos-test.cache-baseline-probe',
      order: 1,
      attach: (context: RunInterceptorContext) => {
        seen.push(context.cache);
        return undefined;
      },
    });

    fixture = await makeAgentFixture({ attempts: [textStep('好的。')] });
    const agent = fixture.agent();
    await agent.start({ input: userInput('你好') });

    expect(seen).toHaveLength(1);
    // 同一个对象：递下去的就是这次运行在用的那份基线，不是一个长得像的替身。
    expect(seen[0]).toBe(agent.model.cache);
    expect(agent.model.cache).toBeDefined();
  });

  it('这次装配不带缓存时，递下去的是明确的「没有基线」', async () => {
    const seen: (CacheBaseline | undefined)[] = [];
    unregister = registerRunInterceptor({
      id: 'topos-test.cache-baseline-probe-off',
      order: 1,
      attach: (context: RunInterceptorContext) => {
        seen.push(context.cache);
        return undefined;
      },
    });

    fixture = await makeAgentFixture({ attempts: [textStep('好的。')] });
    // `cache: false` 是"这次不装缓存"的那一档，此时没有任何基线可以重设——
    // 照 `preview.seam` 那条样板：不接的结果是明确的降级，不是错误。
    const agent = fixture.agent({ cache: false });
    await agent.start({ input: userInput('你好') });

    expect(seen).toEqual([undefined]);
    expect(agent.model.cache).toBeUndefined();
  });
});
