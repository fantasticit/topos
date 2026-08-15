/**
 * 自动压缩：估算越过阈值时，在**发起请求之前**先把历史压掉一段。
 *
 * 三条决定写在这里，因为它们最容易被当成细节：
 *
 *  1. **挂在 `agent.pre-step` 上，主循环一行不改。** 压缩是上下文管理的事，循环不该
 *     认识它——这正是那几个拦截点存在的理由。
 *  2. **压缩失败绝不终止轮次。** 一次压缩没做成，最坏结果是这一步照旧带着长历史去撞
 *     上限，而那与没有压缩时一模一样；把轮次直接打死则是凭空多出来的损失。失败经通知
 *     事件如实说出来，不静默吞掉。
 *  3. **保留最近一段不压。** 全压掉意味着模型手里连刚才那句话的原文都没有了，只剩一段
 *     摘要——那不是省上下文，是把当前任务的现场也一并抹掉。
 *
 * 与 `pressure.ts` 的分工：那条策略只**说**（发提醒事件，让宿主决定），这条策略**做**。
 * 两者可以同时挂——宿主既想看到提醒又想自动压缩是完全正常的诉求。
 */
import type { AgentEvent } from '../protocol/events.js';
import { AGENT_PRE_STEP } from '../loop/events.js';
import type { Disposer } from '../registry/disposer.js';
import type { EventBus } from '../registry/events.js';
import { deriveMessages } from '../session/derive.js';
import type { SessionLog } from '../session/log.js';
import { isModelVisible } from '../session/types.js';
import type { ModelClient } from '../model/client.js';

import { compactSession, type CompactionResult } from './compact.js';
import { estimateContextTokens, type DeclaredBlobBytes } from './estimate.js';

/** 触发档位缺省值：占上限的比例。与 `pressure.ts` 的缺省提醒档一致。 */
export const DEFAULT_AUTO_COMPACT_THRESHOLD = 0.8;

/**
 * 缺省保留的**模型可见事件**条数。
 *
 * 十条约合两三轮对话（一问、一答、若干工具结果）。**这不是调优过的数**，是一个
 * 「够放下当前任务现场」的起点；真实取值应当由宿主按自己的任务形态定。
 * 实际遮蔽点还会被 `resolveMaskBoundary` 往回推到不切断工具配对的位置。
 */
export const DEFAULT_KEEP_RECENT_EVENTS = 10;

/** 压缩没做成时的留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const AUTO_COMPACT_FAILED_CODE = 'topos.context.auto-compact-failed';

/** 已过阈值但没有任何东西可以安全遮蔽时的留痕码。 */
export const AUTO_COMPACT_NOTHING_CODE = 'topos.context.auto-compact-nothing-to-mask';

export interface AutoCompactionOptions {
  readonly bus: EventBus;
  readonly log: SessionLog;
  readonly llm: ModelClient;
  /** 生成摘要用的模型名。可以与主对话不同——摘要是个便宜活。 */
  readonly model: string;
  /** 运行时实例标识，用于判定未闭合锁是"进行中"还是"孤儿"。 */
  readonly lifecycleId: string;
  /** 上下文上限（token）。**只能由调用方给**，理由见 `pressure.ts`。 */
  readonly limitTokens: number;
  /** 触发比例，取值 (0, 1]。缺省 `DEFAULT_AUTO_COMPACT_THRESHOLD`。 */
  readonly threshold?: number | undefined;
  readonly keepRecentEvents?: number | undefined;
  readonly declaredBlobBytes?: DeclaredBlobBytes | undefined;
  /** 宿主可见事件的出口。不给即压缩静默发生——**不推荐**，见文件头第 3 条。 */
  readonly emit?: ((event: AgentEvent) => void) | undefined;
  readonly telemetry?: ((fields: Readonly<Record<string, string | number>>) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}

function validate(options: AutoCompactionOptions): { threshold: number; keepRecent: number } {
  const { limitTokens } = options;
  if (!Number.isInteger(limitTokens) || limitTokens <= 0) {
    throw new RangeError(`上下文上限必须是正整数 token 数，收到 ${String(limitTokens)}`);
  }
  const threshold = options.threshold ?? DEFAULT_AUTO_COMPACT_THRESHOLD;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    throw new RangeError(`触发比例必须落在 (0, 1] 内，收到 ${String(threshold)}`);
  }
  const keepRecent = options.keepRecentEvents ?? DEFAULT_KEEP_RECENT_EVENTS;
  if (!Number.isInteger(keepRecent) || keepRecent < 0) {
    throw new RangeError(`保留条数必须是非负整数，收到 ${String(keepRecent)}`);
  }
  return { threshold, keepRecent };
}

/**
 * 候选遮蔽序号：留下最后 `keepRecent` 条**模型可见事件**，其余的都是候选。
 *
 * 只数模型可见事件而不是所有记录：记账事件（通知、锁标记）不占模型历史的位置，
 * 把它们算进"保留几条"会让实际留给模型的原文时多时少，取决于这段时间恰好写了
 * 多少条通知——那是个与对话内容无关的量。
 *
 * @returns 候选序号；`0` 表示没有可遮蔽的东西。
 */
function candidateSeqOf(
  records: readonly { readonly seq: number; readonly value: { readonly type: string } }[],
  keepRecent: number,
): number {
  const visible = records.filter((record) =>
    isModelVisible(record.value as Parameters<typeof isModelVisible>[0]),
  );
  if (visible.length <= keepRecent) {
    return 0;
  }
  // 保留窗口的第一条**不能**被遮蔽，因此候选点取它的前一条序号。
  return (visible[visible.length - keepRecent]?.seq ?? 1) - 1;
}

function notice(
  emit: ((event: AgentEvent) => void) | undefined,
  code: string,
  message: string,
): void {
  emit?.({ type: 'notice', level: 'warn', code, message });
}

/** 把结局翻译成一条宿主看得懂的通知。成功也要说——见文件头第 3 条。 */
function announce(emit: ((event: AgentEvent) => void) | undefined, result: CompactionResult): void {
  if (result.status === 'completed') {
    emit?.({
      type: 'notice',
      level: 'info',
      code: 'topos.context.compacted',
      message:
        `已压缩历史：遮蔽到第 ${result.maskedThroughSeq} 条，` +
        `估算用量 ${result.tokensBefore} → ${result.tokensAfter} token。`,
    });
    return;
  }
  notice(
    emit,
    AUTO_COMPACT_FAILED_CODE,
    `自动压缩未完成（${result.code}）：${result.message}。本步照常继续。`,
  );
}

/**
 * 把自动压缩接到请求前拦截点上，返回撤销句柄。
 *
 * 配置在**装配期**校验：非法阈值应当在装配时炸，而不是等到几小时后第一次逼近
 * 上限时炸在一次真实运行里。
 */
export function attachAutoCompaction(options: AutoCompactionOptions): Disposer {
  const { threshold, keepRecent } = validate(options);
  const trigger = Math.ceil(threshold * options.limitTokens);
  const estimate = (messages: readonly Parameters<typeof estimateContextTokens>[0][number][]) =>
    estimateContextTokens(messages, {
      ...(options.declaredBlobBytes === undefined
        ? {}
        : { declaredBlobBytes: options.declaredBlobBytes }),
    }).estimatedTokens;

  return options.bus.use(AGENT_PRE_STEP, async (payload, next) => {
    try {
      const records = await options.log.records();
      const history = deriveMessages(options.log.sessionId, records);
      if (estimate(history.messages) < trigger) {
        return next();
      }

      const candidateSeq = candidateSeqOf(records, keepRecent);
      if (candidateSeq <= 0) {
        // 保留窗口自己就超过了上限——压缩帮不上忙，但这件事必须说出来：
        // 静默的话，宿主只会看到一次「上下文超限」而完全不知道压缩试过且无能为力。
        notice(
          options.emit,
          AUTO_COMPACT_NOTHING_CODE,
          `估算已越过 ${trigger} token，但保留窗口内没有可安全遮蔽的内容。` +
            '要么调小保留条数，要么这一步注定超限。',
        );
        return next();
      }

      announce(
        options.emit,
        await compactSession({
          log: options.log,
          llm: options.llm,
          model: options.model,
          lifecycleId: options.lifecycleId,
          candidateSeq,
          estimateTokens: (derived) => estimate(derived.messages),
          ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        }),
      );
    } catch (error) {
      // 压缩这条路上的任何意外都不该把一次本来跑得好好的轮次带走（文件头第 2 条）。
      notice(
        options.emit,
        AUTO_COMPACT_FAILED_CODE,
        `自动压缩抛了异常，本步照常继续：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    void payload;
    return next();
  });
}
