/**
 * 临近上限的提醒策略：请求发出**之前**估一次，越过阈值就发一条宿主可见的事件。
 *
 * **它挂在 `agent/pre-step` 上，主循环一行不改**——这不是省事，是判据：一条上下文
 * 策略若非得改主循环才挂得上，说明拦截点选错了（design D1 就是为这类东西留的）。
 *
 * ## 只发事件，不做压缩
 *
 * 压缩要持锁、要调模型、要往日志里写摘要，是**另一条路**（`context/compact.ts`）。
 * 这里越界实现，就会出现两处都在改同一份历史；而「自动压缩还是等用户确认」本来
 * 就该由宿主按配置决定——本模块的产出只是那个决定所需的三个数。
 *
 * ## 为什么要去抖
 *
 * 用量越过阈值之后，**之后的每一步都仍然在阈值之上**。不去抖，一次长会话会在同一档
 * 上发出几十条一模一样的提醒，而宿主对高频重复提醒的唯一理性反应是忽略它——
 * 于是这条提醒就等于不存在了。
 *
 * 去抖按会话记一个**水位**：只在越到更高一档时提醒，回落后水位跟着降，
 * 因而「压缩完又涨回来」能再次提醒。水位是进程内的、随注册句柄一起生灭的——
 * 它只是"这条提醒刚才说过没有"的备忘，不是任何人的事实来源；即便丢了，
 * 最坏也只是多提醒一次。
 *
 * ## 它与 `model/overflow.ts` 不是一回事
 *
 * 那边是**事后**：请求已经被端点拒了，按错误措辞认出撞墙，裁剪历史再试一次。
 * 这边是**事前**：还没发请求，靠本地估算争取一个决策窗口。两条都要留着——
 * 事前估不准（本地算不出端点的分词），事后又已经赔了一次往返与一次超时。
 */
import { AGENT_PRE_STEP, type PreStepDecision, type PreStepPayload } from '../loop/events.js';
import type { AgentEvent } from '../protocol/events.js';
import type { Disposer } from '../registry/disposer.js';
import type { EventBus } from '../registry/events.js';
import type { SessionId } from '../session/types.js';

import {
  estimateContextTokens,
  type DeclaredBlobBytes,
  type EstimatableMessage,
} from './estimate.js';

/**
 * 缺省阈值：用满八成就提醒。
 *
 * 为什么不是九成五：**处置本身要花上下文**。自动压缩得再发一次模型请求（把待压缩的
 * 历史整个塞进去），等用户确认则要等上一段真实时间而运行还在继续。留两成余量，
 * 是让那次处置本身有地方站；卡到九成五再喊，喊完就没有余量做任何事了。
 */
export const DEFAULT_PRESSURE_THRESHOLDS: readonly number[] = [0.8];

/** 估算自身失败时的通知码。**不静默**：估算瞎了必须有人知道。 */
export const PRESSURE_ESTIMATE_FAILED_CODE = 'CONTEXT_PRESSURE_ESTIMATE_FAILED';

/** 取当前模型历史。允许异步：投影通常要读日志。 */
export type PressureHistorySource = (
  payload: PreStepPayload,
) => readonly EstimatableMessage[] | Promise<readonly EstimatableMessage[]>;

export interface ContextPressureOptions {
  readonly bus: EventBus;
  /** 宿主可见事件的出口。 */
  readonly emit: (event: AgentEvent) => void;
  /**
   * 上下文上限（token）。
   *
   * **只能由调用方给**：兼容端点既不在请求前告知窗口大小，也不随响应回传，
   * 它只存在于模型文档里。本模块因此不猜，也不内置任何"模型名 → 上限"的表——
   * 那种表会在换模型时静默过期，而过期的上限比没有上限更危险。
   */
  readonly limitTokens: number;
  /** 触发档位，占上限的比例，取值 (0, 1]。缺省 `DEFAULT_PRESSURE_THRESHOLDS`。 */
  readonly thresholds?: readonly number[] | undefined;
  readonly history: PressureHistorySource;
  readonly declaredBlobBytes?: DeclaredBlobBytes | undefined;
}

interface Threshold {
  readonly ratio: number;
  readonly tokens: number;
}

function validate(options: ContextPressureOptions): readonly Threshold[] {
  const { limitTokens } = options;
  if (!Number.isInteger(limitTokens) || limitTokens <= 0) {
    throw new RangeError(`上下文上限必须是正整数 token 数，收到 ${String(limitTokens)}`);
  }
  const ratios = options.thresholds ?? DEFAULT_PRESSURE_THRESHOLDS;
  if (ratios.length === 0) {
    throw new RangeError('至少要有一档阈值，否则这条策略永远不会说话');
  }
  for (const ratio of ratios) {
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 1) {
      throw new RangeError(`阈值必须落在 (0, 1] 内，收到 ${String(ratio)}`);
    }
  }
  return [...ratios]
    .sort((left, right) => left - right)
    .map((ratio) => ({ ratio, tokens: Math.ceil(ratio * limitTokens) }));
}

/** 找出估算值越过的最高一档；一档都没越过时返回 `undefined`。 */
function crossedBy(estimated: number, thresholds: readonly Threshold[]): Threshold | undefined {
  let crossed: Threshold | undefined;
  for (const threshold of thresholds) {
    if (estimated >= threshold.tokens) {
      crossed = threshold;
    }
  }
  return crossed;
}

/**
 * 把提醒策略接到请求前拦截点上，返回撤销句柄。
 *
 * 阈值与上限在**装配期**校验：非法配置应当在装配时炸，而不是等到几小时后
 * 第一次逼近上限时炸在一次真实运行里。
 */
export function attachContextPressure(options: ContextPressureOptions): Disposer {
  const thresholds = validate(options);
  /** 每个会话已经提醒到哪一档（比例）。见文件头「为什么要去抖」。 */
  const watermarks = new Map<SessionId, number>();

  const notifyFailure = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    options.emit({
      type: 'notice',
      level: 'warn',
      message: `上下文用量估算失败，本步未做临近检查：${message}`,
      code: PRESSURE_ESTIMATE_FAILED_CODE,
    });
  };

  const check = async (payload: PreStepPayload): Promise<void> => {
    const messages = await options.history(payload);
    const estimate = estimateContextTokens(messages, {
      declaredBlobBytes: options.declaredBlobBytes,
    });
    const crossed = crossedBy(estimate.estimatedTokens, thresholds);
    const previous = watermarks.get(payload.sessionId) ?? 0;
    watermarks.set(payload.sessionId, crossed?.ratio ?? 0);
    if (crossed === undefined || crossed.ratio <= previous) {
      return;
    }
    options.emit({
      type: 'context.pressure',
      estimatedTokens: estimate.estimatedTokens,
      limitTokens: options.limitTokens,
      thresholdRatio: crossed.ratio,
      thresholdTokens: crossed.tokens,
    });
  };

  return options.bus.use(AGENT_PRE_STEP, async (payload, next): Promise<PreStepDecision> => {
    // 先估后走：提醒的全部意义在于**赶在请求发出之前**到达宿主。
    try {
      await check(payload);
    } catch (error) {
      // 估算炸了不能把一次本可跑完的运行赔进去——它只是来提个醒的。
      // 但也不许静默：连"估算瞎了"这件事都藏起来，宿主会以为一直没到阈值。
      try {
        notifyFailure(error);
      } catch {
        // 宿主的事件出口自己炸了，那就更没有别的地方可报了。轮次照常。
      }
    }
    return next();
  });
}
