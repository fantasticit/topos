/**
 * 压缩与提示词缓存基线：**压完必须说一声**。
 *
 * ## 这条用例守的是什么
 *
 * 缓存装配器为一条会话钉一个前缀基线，任何在历史前部的插入、重排、改写、删除都被
 * 当成"有人静默作废了缓存"而抛 `MODEL_CACHE_PREFIX_MUTATED`。而压缩**必然**改写
 * 历史前部——它把最早那一段换成一条摘要。那是一次**已知且合法**的失效，规矩写在
 * `model/cache.ts` 的文件头：合法的前部变更必须显式 `rebase()`。
 *
 * 漏掉那一行的后果不是"缓存少命中一点"，而是**自动压缩一触发，当前这一步的模型
 * 调用当场炸**：`MODEL_CACHE_PREFIX_MUTATED` 没有登记在 `retry.ts` 的分类表里，
 * 归 `fatal`，一次都不重试。对话越长越必然。
 *
 * ## 为什么走 `attachRunInterceptors` 而不是直接调 `attachAutoCompaction`
 *
 * 要钉住的正是**接线**：自己在用例里把回调接上去，测的是"我接的那一根线通不通"，
 * 而产线上那根有没有接根本没被问到（本仓吃过这个亏）。这里从注册表把拦截器取出来
 * 挂，压缩之后拿**主对话那个客户端**再发一次真实调用——它要么通过，要么撞守卫。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

await activateKernelPluginDefinition(createKernelPluginRegistry(), CONTEXT_BUILTIN_PLUGIN, {
  provenance: 'builtin',
});

import { CONTEXT_CONFIG_KEY } from '@/runtime';
import type { AgentConfig } from '@core/composition/agent';
import { attachRunInterceptors } from '@core/composition/interceptors';
import type { RunContext } from '@core/composition/run';
import { AGENT_PRE_STEP, type PreStepPayload } from '@core/loop/events';
import { createCacheAssembler, createModelClient, isModelError } from '@core/model';
import type { CacheAssembler, ModelCallResponse, ModelTransport } from '@core/model';
import { createRegistry } from '@core/registry/index';
import { deriveMessages } from '@core/session/derive';

import { openTempSession, seedHistory, type TempSession } from './compaction-support';

let session: TempSession | undefined;

afterEach(async () => {
  await session?.cleanup();
  session = undefined;
});

const PAYLOAD: PreStepPayload = {
  runId: 'r1',
  sessionId: 'sess-1',
  turnIndex: 0,
  stepIndex: 0,
  claim: { inputs: [] },
  owesTools: false,
};

/** 摘要那次调用用的模型名。**与主对话不同**，好让端点替身分得清是谁在问。 */
const SUMMARY_MODEL = 'summary-test';

const OK: ModelCallResponse = {
  messageId: 'm1',
  text: '好的。',
  reasoning: '',
  toolCalls: [],
  stopReason: 'end_turn',
  usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
};

/**
 * 端点替身。**绝不联网**，且刻意只实现非流式那一条——本用例问的是装配，不是流。
 *
 * `failSummary` 那一档让**摘要那次调用**失败，主对话那次照常成功：压缩因此以
 * `failed` 收场，而"失败也 rebase"与"只有成功才 rebase"在这一档上才分得开。
 */
function transportOf(failSummary = false): ModelTransport {
  return {
    id: 'fake',
    complete: async (request): Promise<ModelCallResponse> => {
      if (failSummary && request.model === SUMMARY_MODEL) {
        throw new Error('摘要那次调用失败');
      }
      return OK;
    },
  };
}

const transport = transportOf();

interface Harness {
  readonly run: RunContext;
  readonly config: AgentConfig;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly cache: CacheAssembler;
  readonly model: ReturnType<typeof createModelClient>;
}

/**
 * 一次运行的最小可挂形态 + 一个**带缓存装配器的主对话客户端**。
 *
 * 缓存装配器在这里显式造出来再交给客户端，是为了让用例能读它的 `rebases`：
 * 那个计数是"压缩承认过自己动了前缀"的唯一凭据，只断言"第二次调用没炸"的话，
 * 把守卫整个关掉也能让用例变绿。
 */
async function harnessOf(
  target: TempSession,
  endpoint: ModelTransport = transport,
): Promise<Harness> {
  const registry = createRegistry();
  const cache = createCacheAssembler();
  const model = createModelClient({ transport: endpoint, cache });
  const run = {
    runId: 'r1',
    signal: new AbortController().signal,
    session: {
      log: target.log,
      workspace: { process: { registry, blobs: {}, transport: endpoint } },
    },
  } as unknown as RunContext;
  const config = {
    modelName: 'gpt-test',
    transport: endpoint,
    extensions: {
      [CONTEXT_CONFIG_KEY]: {
        mode: 'auto',
        limitTokens: 1_000,
        threshold: 0.1,
        keepRecentEvents: 2,
        lifecycleId: 'life-1',
        summaryModel: SUMMARY_MODEL,
      },
    },
  } as unknown as AgentConfig;
  return { run, config, registry, cache, model };
}

/** 往日志里灌一段长内容，把估算顶过阈值。与 `auto-compact.test.ts` 同一手法。 */
async function bloat(log: TempSession['log'], chars = 4_000): Promise<void> {
  await log.append([{ type: 'user.message', text: '很长的粘贴内容。'.repeat(chars / 8) }]);
}

async function runPreStep(registry: ReturnType<typeof createRegistry>): Promise<void> {
  await registry.events.run(AGENT_PRE_STEP, PAYLOAD, async () => ({
    kind: 'proceed' as const,
    claim: PAYLOAD.claim,
  }));
}

describe('压缩之后的缓存基线', () => {
  it('自动压缩改写历史前部之后，主对话客户端还发得出下一次调用', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const harness = await harnessOf(session);

    // 第一次调用：钉下前缀基线（此刻历史还是原样）。
    const before = deriveMessages(session.log.sessionId, await session.log.records());
    await harness.model.call({ model: 'gpt-test', messages: before.messages });

    const detach = attachRunInterceptors({
      run: harness.run,
      config: harness.config,
      cache: harness.model.cache,
    });
    try {
      await runPreStep(harness.registry);
    } finally {
      detach();
    }

    // 压缩真的发生了：历史前部换成了一条摘要。
    const after = deriveMessages(session.log.sessionId, await session.log.records());
    expect(after.messages.map((message) => message.origin.digest)).not.toEqual(
      before.messages.map((message) => message.origin.digest),
    );

    // 而这一次调用**必须通过**：前部变更是压缩自己做的，它得为此重设基线。
    const thrown = await harness.model
      .call({ model: 'gpt-test', messages: after.messages })
      .then(() => undefined)
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_CACHE_PREFIX_MUTATED')).toBe(false);
    expect(thrown).toBeUndefined();
    // 承认过，而不是把守卫关掉了。
    expect(harness.cache.rebases).toBe(1);
    expect(harness.cache.enabled).toBe(true);
  });

  /**
   * **压缩没做成就不许重设基线。**
   *
   * 判据必须落在"压缩真的跑了但没成"这一档上：拿"没越过阈值所以没压"来断言
   * `rebases === 0` 是没有区分力的——那条路径连 `compactSession` 都不会调，
   * 把认账那一行的判据改成恒真也照样绿（实测过，变异杀不死）。
   */
  it('压缩跑了但没做成时不重设基线', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const harness = await harnessOf(session, transportOf(true));

    const detach = attachRunInterceptors({
      run: harness.run,
      config: harness.config,
      cache: harness.model.cache,
    });
    try {
      await runPreStep(harness.registry);
    } finally {
      detach();
    }

    // 压缩确实动过手：锁开过，但摘要没落盘。
    const types = (await session.log.records()).map((record) => record.value.type);
    expect(types).not.toContain('compaction.summary');
    expect(harness.cache.rebases).toBe(0);
  });
});
