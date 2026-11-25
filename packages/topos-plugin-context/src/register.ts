/**
 * 上下文插件**往运行时里挂东西的那一处**：一条投影规则 + 三条拦截器。
 *
 * ## 三条拦截器，坐三个位置
 *
 * | id | 座次（order） | 挂在哪 | 为什么在这个位置 |
 * |---|---|---|---|
 * | `spill` | `output-transform`（20） | `tools.post-execute` | 截断要发生在结果进上下文之前，与注入无关 |
 * | `context-compaction` | `history-rewrite`（25） | `agent.pre-step` | **必须排在三个注入座位之前**：它遮蔽历史 |
 * | `context-pressure` | `request-observe`（60） | `agent.request` | 请求已装配、即将发出——它报的就是那一份 |
 *
 * 后两条是**同一块能力的两半，位置恰好相反**。压缩那一半靠 `order` 排（它与三条
 * 注入同挂一个拦截点），数字一律引 core 的 `RUN_INTERCEPTOR_ORDERS`：那是一条
 * **跨包**约束（中间夹着别的插件坐的三个注入座位，30/40/50），自带数字等于
 * 让一条跨包约束有两个出处。跨包的那条次序由验收包在全部官方插件激活后断言
 * （`topos-plugin-acceptance/test/catalog/interceptor-seating.test.ts`）。
 *
 * 估算那一半**已经不靠数字了**：它搬到了 `agent/request`，而那个拦截点整个派发在
 * `agent/pre-step` 之后——"排在三条注入之后"从此是结构，不是约定。搬家的理由是
 * order 排不出来的那一半：`agent/pre-step` 派发在本步输入**落盘之前**，于是一句
 * 超长的粘贴要等下一步才被算进去。order 60 留着，它现在只回答同一拦截点内的先后。
 *
 * ## 谁负责登记
 *
 * 本文件只导出按运行求值的贡献。标准插件入口 `plugin.ts` 经 registrar 登记投影与
 * 拦截器，激活事务负责统一撤销；公共入口本身没有全局副作用。
 */
import {
  RUN_INTERCEPTOR_ORDERS,
  modelClientOf,
  type RunInterceptorContext,
} from '@topos/core/extension';
import type { Disposer, Tool, ToolExtension } from '@topos/core';
import { replaysReasoning } from '@topos/core/thinking';

import { attachAutoCompaction } from './auto-compact.js';
import { createBlobReadTool, createSessionRecordedLocators } from './blob-read.js';
import { attachContextPressure } from './pressure.js';
import { limitContradictionOf } from './limit-sanity.js';
import { contextConfigOf, spillConfigOf } from './runtime.js';
import { DEFAULT_TOOL_OUTPUT_LIMIT, attachSpillPolicy } from './spill-policy.js';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export { CONTEXT_PLUGIN_ID } from './events.js';

/**
 * 溢出策略：注册在进程级总线上，一次运行一份，跑完就摘。
 *
 * **默认装上。** 不装的后果是一次 `yes` 就能把上下文撑爆，而这不是一个部署方
 * 应当默认承担的风险；要自己接管截断的宿主显式给 `{ enabled: false }`。
 */
function attachSpill({ run, config }: RunInterceptorContext): Disposer | undefined {
  const spill = spillConfigOf(config);
  if (spill.enabled === false) {
    return undefined;
  }
  const runtime = run.session.workspace.process;
  return attachSpillPolicy({
    bus: runtime.registry.events,
    blobs: runtime.blobs,
    runId: run.runId,
    historicalReceipts: contextConfigOf(config)?.mode === 'auto',
    ...(spill.outputLimit === undefined ? {} : { limit: spill.outputLimit }),
  });
}

/**
 * 自动压缩：**排在三条注入之前**（order 25）。
 *
 * 顺序的理由写在 core 的 `RUN_INTERCEPTOR_ORDERS` 上：它遮蔽历史，而注入的幂等判据是
 * "这一行现在还看得见吗"——反过来排会让一条被遮蔽的记忆在本步彻底消失。
 *
 * **压缩看配置，`notify` 模式下整条不装**：压不压由收到提醒事件的人决定，
 * 那条路径不在本包里。
 */
function attachContextCompaction({
  run,
  config,
  cache,
}: RunInterceptorContext): Disposer | undefined {
  const context = contextConfigOf(config);
  if (context === undefined || context.mode !== 'auto') {
    return undefined;
  }
  return attachAutoCompaction({
    includeReasoning: replaysReasoning(config.thinking),
    thinking:
      context.summaryModel === undefined || context.summaryModel === config.modelName
        ? config.thinking
        : undefined,
    bus: run.session.workspace.process.registry.events,
    log: run.session.log,
    blobs: run.session.workspace.process.blobs,
    // **摘要那次调用不带提示词缓存**，理由写在 `@topos/core/extension` 的
    // `modelClientOf` 上：缓存装配器会为一条会话钉一个前缀基线，而每次压缩发出的
    // 前缀都不一样，复用主对话那个客户端会让第二次压缩必然撞守卫而失败。
    llm: modelClientOf(run, { ...config, cache: false }),
    /*
     * **压完要跟主对话那个客户端认账**。摘要一落盘，历史前部就换了内容，而缓存守卫
     * 只看得见「第 1 段被改写了」——它抛的 `MODEL_CACHE_PREFIX_MUTATED` 归 `fatal`，
     * 一次都不重试，于是自动压缩每触发一次就把当前这一步的模型调用打死一次。
     * 基线由 core 经拦截器上下文递进来（`RunInterceptorContext.cache`）：
     * 本包造不出、也不该造那个客户端。
     */
    ...(cache === undefined ? {} : { onHistoryRewritten: () => cache.rebase() }),
    model: context.summaryModel ?? config.modelName,
    lifecycleId: context.lifecycleId,
    audience: { runId: run.runId },
    limitTokens: context.limitTokens,
    emit: config.events ?? ((): void => undefined),
    ...(context.threshold === undefined ? {} : { threshold: context.threshold }),
    ...(context.keepRecentEvents === undefined
      ? {}
      : { keepRecentEvents: context.keepRecentEvents }),
    ...(config.telemetry === undefined ? {} : { telemetry: config.telemetry }),
    signal: run.signal,
  });
}

/**
 * 临近上限的提醒：挂 `agent/request`（请求已装配、即将发出）。
 *
 * **它此前挂在 `agent/pre-step`，靠 order 60 排在三条注入之后**。那个座位解决了
 * "漏算本步注入的记忆与工作项视图"，但解决不了另一半——`agent/pre-step` 派发在
 * 本步**认领的输入落盘之前**，于是一句超长的粘贴要等到下一步才被算进去
 * （实测：78,644 字，本轮 9,244 token，下一轮 127,222）。
 *
 * 那个顺序动不得（拦截器要能改写、拒绝输入，改写后的那一份才是要落盘的），
 * 所以拆成两个拦截点。搬过来之后"排在三条注入之后"由**结构**保证：
 * 三条注入全在 `agent/pre-step` 上，而 `agent/request` 整个在它之后派发。
 * order 60 保留，它现在只回答"同一个拦截点上的先后"。
 *
 * **提醒总是装**（与压缩不同）：宿主既想在界面上看到"快满了"、又想让运行自己撑过去，
 * 是完全正常的诉求。
 *
 * **历史来源缺省就是载荷里那一份**——这一步真正发出去的内容。此前的缺省是现读日志
 * 再投影，那与"实际发出去的那一份"之间有一条无法弥合的缝，本步的输入正是从那里漏掉的。
 */
function attachContextPressureHook({ run, config }: RunInterceptorContext): Disposer | undefined {
  const context = contextConfigOf(config);
  if (context === undefined) {
    return undefined;
  }
  return attachContextPressure({
    includeReasoning: replaysReasoning(config.thinking),
    bus: run.session.workspace.process.registry.events,
    emit: config.events ?? ((): void => undefined),
    limitTokens: context.limitTokens,
    /*
     * **上限对不对，端点已经回答过了**（`limit-sanity.ts` 写着判据为什么是硬的）。
     * 接线在这里而不是让那一层自己读日志：它拿的是拦截点载荷，既没有 `SessionLog`
     * 也不该有。压缩那一半读的是同一个判定——两处认同一份事实。
     */
    contradiction: async () =>
      limitContradictionOf(await run.session.log.records(), context.limitTokens),
    /*
     * **来源原样带过去**：提醒里那个数是猜的时候，收到提醒的人必须听得见这句。
     * 在这里丢掉它，界面上就只剩一个看起来很确定的数字。
     */
    ...(context.limitSource === undefined ? {} : { limitSource: context.limitSource }),
    ...(context.history === undefined ? {} : { history: context.history }),
    ...(context.thresholds === undefined ? {} : { thresholds: context.thresholds }),
  });
}

export const CONTEXT_RUN_INTERCEPTORS = Object.freeze([
  Object.freeze({
    id: 'tool-output-spill',
    order: RUN_INTERCEPTOR_ORDERS['output-transform'],
    attach: attachSpill,
  }),
  Object.freeze({
    id: 'context-compaction',
    order: RUN_INTERCEPTOR_ORDERS['history-rewrite'],
    attach: attachContextCompaction,
  }),
  Object.freeze({
    id: 'context-pressure',
    order: RUN_INTERCEPTOR_ORDERS['request-observe'],
    attach: attachContextPressureHook,
  }),
]);

/**
 * 溢出内容的回读工具（`blob_read`）。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：它要一份**会话级**的白名单
 * （本会话日志里出现过哪些定位符），而会话层只有拿到 `RunContext` 才够得着。
 *
 * **关掉溢出就不装它**：没有溢出就不会有定位符被记进日志，白名单恒空，
 * 那时装上它等于给模型一个每次调用都被拒绝的选项。判定与 `attachSpill` 逐字同义
 * ——两处必须同源，否则"装了工具却没有溢出"这种组合会悄悄出现。
 */
export function blobReadToolExtension(spill: { readonly enabled?: boolean } = {}): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const configured = spillConfigOf(config);
    if (spill.enabled === false || configured.enabled === false) {
      return [];
    }
    return [
      createBlobReadTool({
        locators: createSessionRecordedLocators(run.session.log),
        // 与 `attachSpill` 读同一份配置：说明里的阈值必须就是真正截断的那个数。
        outputLimit: configured.outputLimit ?? DEFAULT_TOOL_OUTPUT_LIMIT,
      }),
    ];
  };
}
