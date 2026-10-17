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
 *
 * ## 为什么在验收包而不在上下文插件里
 *
 * 被测的是上下文插件的压缩与 core 的模型客户端、缓存守卫**两边的接缝**：改 core 的
 * 缓存守卫会让它红，插件包自己的用例不该因 core 内部的改动而红。运行拦截器也不再由
 * 用例手工登记，而是走插件自己的 `activate`——产线上那条登记路径一并被走到。
 *
 * 缓存装配器不在 core 的公开面上，所以客户端经公开的 `modelClientOf` 装配（与产线同一条），
 * 「压缩承认过自己动了前缀」改为数客户端 `cache.rebase` 的调用次数；守卫是否真在场，
 * 由一条对照用例钉住（不压缩、直接改前部，必须撞守卫）。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_PRE_STEP,
  createRegistry,
  deriveMessages,
  isModelError,
  openSessionLog,
  type AgentConfig,
  type ModelCallResponse,
  type ModelClient,
  type ModelTransport,
  type PreStepPayload,
  type SessionEvent,
  type SessionLog,
} from '@topos/core';
import {
  attachRunInterceptors,
  modelClientOf,
  registerRunInterceptor,
  type RunInterceptor,
} from '@topos/core/extension';
import { createLocalEventStore } from '@topos/core/testing';
import { COMPACTION_SUMMARY_EVENT, CONTEXT_CONFIG_KEY } from '@topos/plugin-context';
import contextPlugin from '@test-plugin/context';

type RunContext = Parameters<typeof modelClientOf>[0];

/** 走插件自己的 `activate`，把它登记的运行拦截器原样登记进 core。 */
function activateContextInterceptors(): void {
  const collected: RunInterceptor[] = [];
  const registrar = {
    register(kind: string, _id: string, contribution: unknown): void {
      const interceptor = (contribution as { runInterceptor?: RunInterceptor }).runInterceptor;
      if (kind === 'interceptor' && interceptor !== undefined) {
        collected.push(interceptor);
      }
    },
  };
  contextPlugin.activate(registrar as never);
  for (const interceptor of collected) {
    registerRunInterceptor(interceptor);
  }
}

activateContextInterceptors();

interface TempSession {
  readonly log: SessionLog;
  cleanup(): Promise<void>;
}

/** 开一份落在临时目录里的真会话日志。 */
async function openTempSession(sessionId = 'sess-1'): Promise<TempSession> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-cache-rebase-'));
  const store = createLocalEventStore<SessionEvent>({ root });
  return {
    log: openSessionLog({ store, sessionId }),
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** 一段典型历史：系统提示词、两轮对话、一次完整的工具调用与结果。 */
const SEED_HISTORY: readonly SessionEvent[] = [
  { type: 'session.started', sessionId: 'sess-1', cwd: '/w' },
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '把超时改成 30 秒' },
  {
    type: 'assistant.message',
    text: '我先读一下配置。',
    toolCalls: [{ callId: 'c1', name: 'read_file', input: { path: 'config.json' } }],
  },
  { type: 'tool.result', callId: 'c1', name: 'read_file', output: '{"timeoutMs":5000}' },
  { type: 'assistant.message', text: '已改为 30000 毫秒。' },
  { type: 'user.message', text: '再跑一下测试' },
];

async function seedHistory(log: SessionLog): Promise<void> {
  await log.append(SEED_HISTORY);
}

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
  readonly model: ModelClient;
  /** 压缩承认过自己动了前缀的次数：客户端 `cache.rebase` 被调用了几次。 */
  readonly rebases: () => number;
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
  const model = modelClientOf(run, config);
  const baseline = model.cache;
  if (baseline === undefined) {
    throw new Error('缺省装配应当带缓存基线');
  }
  let rebases = 0;
  const rebase = baseline.rebase.bind(baseline);
  (baseline as { rebase: () => void }).rebase = () => {
    rebases += 1;
    rebase();
  };
  return {
    run,
    config,
    registry,
    model,
    rebases: () => rebases,
  };
}

/** 往日志里灌一段长内容，把估算顶过阈值。与 `auto-compact.test.ts` 同一手法。 */
async function bloat(log: SessionLog, chars = 4_000): Promise<void> {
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
    const outcome = await harness.model
      .call({ model: 'gpt-test', messages: after.messages })
      .then((value) => ({ value }))
      .catch((error: unknown) => ({ error }));

    expect('error' in outcome ? outcome.error : undefined).toBeUndefined();
    // 承认过，而不是把守卫关掉了。
    expect(harness.rebases()).toBe(1);
    // 缓存守卫仍在场且生效：`cacheApplied` 是客户端公开面上「本次调用缓存是否在起作用」的
    // 读数（等于装配器的 `enabled`）。只断言 `model.cache` 在场区分不了「在场但被降级禁用」——
    // 被禁用的装配器不查前缀，调用照样不炸，`rebases` 计数照样是 1。
    expect('value' in outcome ? outcome.value.cacheApplied : undefined).toBe(true);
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
    const types = (await session.log.records()).map((record) =>
      record.value.type === 'extension' ? record.value.extType : record.value.type,
    );
    expect(types).not.toContain(COMPACTION_SUMMARY_EVENT);
    expect(harness.rebases()).toBe(0);
  });

  /**
   * 对照：**守卫是活的**。不经压缩、直接把前部改掉，主对话客户端必须撞
   * `MODEL_CACHE_PREFIX_MUTATED`。没有这一条，「压缩后第二次调用没炸」可能只是
   * 因为缓存根本没装，上面两条就都是空转。
   */
  it('不经压缩直接改写历史前部会撞缓存守卫', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    const harness = await harnessOf(session);

    const before = deriveMessages(session.log.sessionId, await session.log.records());
    await harness.model.call({ model: 'gpt-test', messages: before.messages });

    const thrown = await harness.model
      .call({ model: 'gpt-test', messages: before.messages.slice(1) })
      .then(() => undefined)
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_CACHE_PREFIX_MUTATED')).toBe(true);
    expect(harness.rebases()).toBe(0);
  });
});
