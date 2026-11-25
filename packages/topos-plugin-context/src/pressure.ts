/**
 * 临近上限的提醒策略：请求发出**之前**估一次，越过阈值就发一条宿主可见的事件。
 *
 * **它挂在 `agent/request` 上**——请求已经装配好、即将发出的那一刻。
 *
 * ## 为什么不是 `agent/pre-step`
 *
 * 它原本挂在那里，而那里**派发在本步认领的输入落盘之前**。于是一句超长的粘贴
 * 要等到下一步才被算进去：实测 78,644 字的一句话，本轮估算 9,244 token
 * （只有系统提示词），下一轮才是 127,222——真正把上下文撑爆的那一步，提醒没赶上。
 *
 * 那个顺序不是随便排的：拦截器要能**改写或拒绝**本次输入，改写后的那一份才是要
 * 落盘的，所以 `agent/pre-step` 必须在落盘之前。两个相反的要求落在同一个时刻上，
 * 解法是**拆**，不是调顺序——改写留在 `agent/pre-step`，估算搬到 `agent/request`。
 * 副产品是这条相对次序从此由结构保证：`agent/request` 天然在三条注入之后，
 * 不再靠 order 数字排出来。
 *
 * `agent/request` 的载荷直接带着**这一步真正要发的那份历史**，因此缺省不必再去
 * 读一遍日志——"读到的"与"发出去的"之间从此没有缝。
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
import {
  AGENT_REQUEST,
  type AgentEvent,
  type Disposer,
  type EventBus,
  type RequestPayload,
  type SessionId,
} from '@topos/core';

import { estimateContextTokens, type EstimatableMessage } from './estimate.js';
import {
  LIMIT_CONTRADICTED_CODE,
  limitContradictionMessage,
  type LimitContradiction,
} from './limit-sanity.js';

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

/**
 * 「刚才那条提醒里的上限是猜的」的留痕码。**结构化，消费者据它分流**，不必匹配文案。
 */
export const CONTEXT_LIMIT_ASSUMED_CODE = 'topos.context.limit-assumed';

/** 临近上限那条提醒的码。它走平台通用的 `notice`，客户端不认识本包也照常显示。 */
export const CONTEXT_PRESSURE_CODE = 'topos.context.pressure';

/** 千分位，估计值不必精确到个位。 */
function grouped(value: number): string {
  return value.toLocaleString('en-US');
}

/**
 * 临近上限的提醒：**一条带数的 `notice`**，不是一种只有本包认识的事件。
 *
 * **必须带数字**：只说「快满了」而不说用了多少、上限多少，用户没法判断是"马上收尾"还是
 * "还早"。用量是**估计值**（`estimate.ts` 明说量级正确、方向偏高），所以印的是「约」。
 * 走 `warn` 而不是 `error`：它是提前预警，这一刻什么都还没坏。
 *
 * 它此前是一种平台协议事件，于是每个客户端都得为它写一支专门的分支；改成通用提示之后，
 * 桌面端与命令行都按 `notice` 的既有规矩显示，平台里不再有这个领域的任何字节。
 */
export function pressureNotice(estimatedTokens: number, limitTokens: number): AgentEvent {
  return {
    type: 'notice',
    level: 'warn',
    code: CONTEXT_PRESSURE_CODE,
    message: `上下文已使用约 ${grouped(estimatedTokens)} / ${grouped(limitTokens)} token，接近上限。`,
  };
}

/**
 * 上限这个数**是谁说的**。
 *
 * `configured` = 部署方真的给了（模型档案里那一格）；`assumed` = 组合根在不知道的
 * 情况下取了一个保守假定值，好让这块能力至少说得出一句话。
 *
 * 分这两档不是记账癖：假定值**可能差一个数量级**。把它当事实印出去，用户会照着一个
 * 猜出来的数判断"还能聊多久"；而那正是"看着有、其实没有"的另一种形态——比整块不装
 * 更坏，因为它还带着一个具体数字的可信度。
 */
export type ContextLimitSource = 'configured' | 'assumed';

/**
 * 取当前模型历史。允许异步：自己去投影通常要读日志。
 *
 * **缺省不用它**：拦截点的载荷里就带着本步要发的那一份，那是唯一与实际发出内容
 * 不可能有出入的来源。留这个口子是给宿主换一份候选历史用的（例如"压缩之后会变成
 * 什么样"这类假设性估算），以及给用例。
 */
export type PressureHistorySource = (
  payload: RequestPayload,
) => readonly EstimatableMessage[] | Promise<readonly EstimatableMessage[]>;

export interface ContextPressureOptions {
  readonly includeReasoning?: boolean | undefined;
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
  /**
   * 上面那个数是谁说的。**缺省 `configured`**——不说就是"部署方给的"，
   * 这条附注因此是纯加法：既有装配一行不改，行为一字不变。
   */
  readonly limitSource?: ContextLimitSource | undefined;
  /** 触发档位，占上限的比例，取值 (0, 1]。缺省 `DEFAULT_PRESSURE_THRESHOLDS`。 */
  readonly thresholds?: readonly number[] | undefined;
  /**
   * 换一份历史来估。**缺省是拦截点载荷里那一份**——也就是这一步真正发出去的内容。
   *
   * 从前它是必填的，缺省由组合根现读日志再投影。那份缺省有一条无法弥合的缝：
   * 读的是"此刻的日志"，而发的是"装配器投影出来的那一份"，两者之间没有任何机制
   * 保证相等——本步刚认领的输入正是从这条缝里漏掉的。
   */
  readonly history?: PressureHistorySource | undefined;
  /**
   * 问一句「上面那个上限是不是已经被端点证伪了」。**不给即不检查**（降级明确）。
   *
   * 做成回调而不是让本模块自己去读日志：这一层拿的是拦截点载荷，它既没有 `SessionLog`
   * 也不该有——判定住在 `limit-sanity.ts`，接线由组合根做（`register.ts`）。
   */
  readonly contradiction?: (() => Promise<LimitContradiction | undefined>) | undefined;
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
  /**
   * 已经说过"上限填错了"的会话。**一条会话只说一次**：那个数字不会自己变好，
   * 每一步重复一遍只会把它自己也变成噪音——而这条恰恰是要用户去动手改的。
   */
  const contradicted = new Set<SessionId>();

  const notifyFailure = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    options.emit({
      type: 'notice',
      level: 'warn',
      message: `上下文用量估算失败，本步未做临近检查：${message}`,
      code: PRESSURE_ESTIMATE_FAILED_CODE,
    });
  };

  const check = async (payload: RequestPayload): Promise<void> => {
    /*
     * **上限已经被端点证伪时，这条提醒本身就是假的。**
     *
     * 端点成功吃下去过的输入 token 数不可能超过它真实的窗口，所以"实测 > 配置"
     * 一定意味着配置填小了。照那个数喊"接近上限"，用户得到的是每一步一条误报，
     * 而真实窗口还空着 99%——实测那次差了一百倍（填 10000，真实 1,048,576）。
     *
     * 换成一条**说得出为什么、也说得出去哪儿改**的话，并且不再发常规提醒：
     * 两条一起发的话，用户先读到的仍是那个错的余量数字。
     */
    const contradiction = await (options.contradiction ?? (async () => undefined))();
    if (contradiction !== undefined) {
      if (!contradicted.has(payload.sessionId)) {
        contradicted.add(payload.sessionId);
        options.emit({
          type: 'notice',
          level: 'warn',
          code: LIMIT_CONTRADICTED_CODE,
          message: limitContradictionMessage(contradiction, options.limitSource === 'assumed'),
        });
      }
      return;
    }
    const messages = await (options.history ?? ((at: RequestPayload) => at.messages))(payload);
    const estimate = estimateContextTokens(messages, options.includeReasoning);
    const tokens =
      options.history === undefined
        ? (payload.budget?.totalReservedTokens ?? estimate.estimatedTokens)
        : estimate.estimatedTokens;
    const crossed = crossedBy(tokens, thresholds);
    const previous = watermarks.get(payload.sessionId) ?? 0;
    watermarks.set(payload.sessionId, crossed?.ratio ?? 0);
    if (crossed === undefined || crossed.ratio <= previous) {
      return;
    }
    options.emit(pressureNotice(tokens, options.limitTokens));
    /*
     * **附注紧跟着那个数**，不是在运行开始时说一次。
     *
     * 说一次的话，它出现在用户还没有任何理由关心上限的时刻，等到几十轮之后
     * 真的看见"接近上限"时，那句免责早就翻到屏幕外面去了。跟着提醒走还顺带
     * 白拿了去抖：水位管着提醒发几次，这条就发几次。
     */
    if (options.limitSource === 'assumed') {
      options.emit({
        type: 'notice',
        level: 'warn',
        code: CONTEXT_LIMIT_ASSUMED_CODE,
        message:
          `上面那个 ${options.limitTokens} token 的上限是**假定值**：这个模型档案没有填` +
          '上下文窗口，而兼容端点既不在请求前告知窗口、也不随响应回传。' +
          '真实窗口可能比它大得多，也可能更小；在把它填准之前，' +
          '这条提醒只到量级，且历史一个字都不会被自动压缩。',
      });
    }
  };

  return options.bus.use(AGENT_REQUEST, async (payload, next): Promise<void> => {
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
