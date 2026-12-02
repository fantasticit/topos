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
import {
  AGENT_PRE_STEP,
  deriveMessages,
  type BlobStore,
  type AgentEvent,
  type Disposer,
  type EventBus,
  type ModelClient,
  type ModelMessage,
  type SessionLog,
} from '@topos/core';

import { replaceHistoricalToolOutputs } from '@topos/core/extension';

import { compactSession, type CompactionResult } from './compact.js';
import { estimateContextTokens } from './estimate.js';
import {
  LIMIT_CONTRADICTED_CODE,
  limitContradictionMessage,
  limitContradictionOf,
} from './limit-sanity.js';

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

/**
 * 保留窗口的**token 预算**，按上限的比例给。
 *
 * ## 为什么光有条数不够——这条是实测逼出来的
 *
 * 只按条数留最近十条，遇到「大头就在最近十条里」时压缩**系统性地无效**，而且它
 * 不报错：被遮蔽的是最早那几条短消息（一句"你好"、一条 user.message），换来的摘要
 * 比它们加起来还长，于是压完反而变大。用户实测记下的两次都是这个形态：
 *
 * ```
 * 已压缩历史：遮蔽到第 10 条，估算用量 12796 → 13415 token。
 * 已压缩历史：遮蔽到第 37 条，估算用量 15288 → 15459 token。
 * ```
 *
 * 两次都是**净增**。更坏的是它会立刻再触发一次（仍然超阈值），每次再加一条摘要——
 * 越压越大，直到撞上限。
 *
 * 上下文的大头从来不是"最近几条"，是**少数几条巨大的消息**（一次 `find /` 的输出、
 * 一整份贴进来的文件、一段几百行的代码）。按条数留，它们必然整个落在窗口里。
 *
 * 于是保留窗口由**两个上限**共同划定，谁先到算谁：条数管"现场够不够完整"，
 * token 管"留下来的这段有多大"。0.3 是个起点而不是调优结果——留三成给现场、
 * 腾七成出来，在 128k 与 10k 两种窗口上都说得通。
 */
export const DEFAULT_KEEP_RECENT_RATIO = 0.3;

/** 压缩没做成时的留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const AUTO_COMPACT_FAILED_CODE = 'topos.context.auto-compact-failed';

/** 已过阈值但没有任何东西可以安全遮蔽时的留痕码。 */
export const AUTO_COMPACT_NOTHING_CODE = 'topos.context.auto-compact-nothing-to-mask';

export interface AutoCompactionOptions {
  readonly blobs?: BlobStore | undefined;
  readonly includeReasoning?: boolean | undefined;
  readonly thinking?: import('@topos/core/thinking').ThinkingRequest | undefined;
  readonly bus: EventBus;
  readonly log: SessionLog;
  readonly llm: ModelClient;
  /** 生成摘要用的模型名。可以与主对话不同——摘要是个便宜活。 */
  readonly model: string;
  /** 运行时实例标识，用于判定未闭合锁是"进行中"还是"孤儿"。 */
  readonly lifecycleId: string;
  /** 与主模型请求相同的受众，用于计入当前运行可见的受限槽位。 */
  readonly audience?: Readonly<Record<string, string>> | undefined;
  /** 上下文上限（token）。**只能由调用方给**，理由见 `pressure.ts`。 */
  readonly limitTokens: number;
  /** 触发比例，取值 (0, 1]。缺省 `DEFAULT_AUTO_COMPACT_THRESHOLD`。 */
  readonly threshold?: number | undefined;
  readonly keepRecentEvents?: number | undefined;
  /**
   * 保留窗口的 token 上限。缺省 `DEFAULT_KEEP_RECENT_RATIO × limitTokens`。
   *
   * **与条数上限是与的关系**（谁先到算谁），理由写在那个常量上：只按条数留，
   * 「大头就在最近几条里」时压缩系统性无效且不报错——压完反而变大。
   */
  readonly keepRecentTokens?: number | undefined;
  /** 宿主可见事件的出口。不给即压缩静默发生——**不推荐**，见文件头第 3 条。 */
  readonly emit?: ((event: AgentEvent) => void) | undefined;
  /**
   * **压缩成功后必须调的那一下**：告诉持有提示词缓存基线的人"历史前部是我改的"。
   *
   * 不给它的后果不是少命中一点缓存，而是**这一步的模型调用当场炸**：守卫看到的只是
   * 「第 1 段被改写了」，抛 `MODEL_CACHE_PREFIX_MUTATED`，而那个码归 `fatal`
   * 一次都不重试。压缩本身是文件头第 2 条保护的（失败不终止轮次），但这次失败发生在
   * `next()` 之后的模型调用里，那条 try/catch 够不着。
   *
   * 只在 `completed` 时调：`rejected` / `failed` 一个字节都没动，重设基线只会让
   * 遥测里的 `rebases` 虚高，而那个数字存在的理由正是"频繁重设意味着缓存没起作用"。
   */
  readonly onHistoryRewritten?: (() => void) | undefined;
  readonly telemetry?: ((fields: Readonly<Record<string, string | number>>) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}

interface CompactionLimits {
  readonly threshold: number;
  readonly keepRecent: number;
  readonly keepTokens: number;
}

function validate(options: AutoCompactionOptions): CompactionLimits {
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
  const keepTokens =
    options.keepRecentTokens ?? Math.ceil(DEFAULT_KEEP_RECENT_RATIO * options.limitTokens);
  if (!Number.isInteger(keepTokens) || keepTokens <= 0) {
    throw new RangeError(`保留窗口的 token 上限必须是正整数，收到 ${String(keepTokens)}`);
  }
  return { threshold, keepRecent, keepTokens };
}

/**
 * 候选遮蔽序号：**从最后一条往前收保留窗口，条数与 token 谁先到算谁**，
 * 窗口之前的全是候选。
 *
 * 判据落在**投影出来的消息**上而不是日志记录上，理由与从前只数"模型可见事件"
 * 一样：记账事件（通知、锁标记）不占模型历史的位置，把它们算进来会让实际留给模型
 * 的原文时多时少，取决于这段时间恰好写了多少条通知——那是个与对话内容无关的量。
 * 现在还多一条：要按 token 收窗口，就得拿到真正会发给模型的那份内容。
 *
 * **系统提示词不参与**：`deriveMessages` 把它排在最前，而它压根不在可遮蔽的序列里
 * （`compactSession` 那边同样把它排除）。算进来只会让窗口白白少一条真正的对话。
 *
 * **至少留一条**：全遮蔽掉意味着模型手里连刚才那句话的原文都没有，只剩一段摘要。
 * 那不是省上下文，是把当前任务的现场也一并抹掉。哪怕这一条自己就超预算也留着——
 * 那时压缩帮不上忙，但那是**下一步就要撞上限**的事实，不该由这里伪装成已解决。
 *
 * ## 候选序号取窗口之前的**最大**序号，不是窗口前那一条的序号
 *
 * 消息的位置顺序与序号顺序**不一致**：上一次压缩的摘要站在最前面，序号却比它后面
 * 那些幸存者都大（`derive.ts` 的 `replace` 分支写着为什么）。第一版取的是窗口前那一条
 * 的序号，当它落在幸存者里时，切点 T2 小于上一份摘要的序号 摘要序号，于是：
 *
 *  - 投影按 `seq > T2` 留幸存者，上一份摘要（摘要序号 > T2）**活了下来**；
 *  - 生成新摘要时按 `seq ≤ T2` 取记录，上一份摘要的事件被排除在外，新摘要是从
 *    **原始的早期历史**重新写的。
 *
 * 模型手里于是有两份内容重叠、顺序颠倒的摘要，各带一节「下一步待办」——长任务里
 * 它会反复复述同一个下一步。取最大序号后切点至少是 摘要序号：两份摘要合成一份，新摘要的
 * 输入正是「旧摘要 + 被遮蔽的幸存者」。代价是窗口里那几条序号小于 摘要序号 的幸存者也一并
 * 进了摘要，保留的原文比 `keepRecent` 少几条——比两份摘要互相打架便宜得多。
 *
 * @returns 候选序号；`0` 表示没有可遮蔽的东西。
 */
function candidateSeqOf(
  messages: readonly ModelMessage[],
  limits: { readonly keepRecent: number; readonly keepTokens: number },
  costOf: (message: ModelMessage) => number,
): number {
  const body = messages.filter((message) => message.role !== 'system');
  let kept = 0;
  let tokens = 0;
  let index = body.length - 1;
  for (; index >= 0; index -= 1) {
    const message = body[index];
    if (message === undefined) {
      break;
    }
    const cost = costOf(message);
    if (kept > 0 && (kept >= limits.keepRecent || tokens + cost > limits.keepTokens)) {
      break;
    }
    kept += 1;
    tokens += cost;
  }
  // 走到头即整段都在保留窗口里——没有任何东西可以遮蔽。
  if (index < 0) {
    return 0;
  }
  const masked = body.slice(0, index + 1);
  const cut = Math.max(...masked.map((message) => message.origin.seq));
  // 切到最大序号后什么都不剩（窗口里全是比上一份摘要还早的幸存者）：遮了等于全抹掉。
  return body.some((message) => message.origin.seq > cut) ? cut : 0;
}

function notice(
  emit: ((event: AgentEvent) => void) | undefined,
  code: string,
  message: string,
): void {
  emit?.({ type: 'notice', level: 'warn', code, message });
}

/** 千位分隔。四位以上的 token 数不分隔，读的人要在心里断一次。 */
function counted(value: number): string {
  return value.toLocaleString('en-US');
}

/**
 * 压完这条通知怎么说。
 *
 * ## 用词
 *
 * 从前说的是「已压缩历史：遮蔽到第 37 条」。「遮蔽」与那个「第 37 条」都是**内部
 * 词汇**——前者是日志层的动作名，后者是日志序号，而界面上根本没有一处能让用户把
 * 「第 37 条」对上任何东西。用户读到的只有一串不知道指着什么的数字。
 *
 * 改成说这件事本身：**早期对话被归纳成了一段摘要，上下文占用从多少变成了多少**。
 *
 * ## 省下多少要直说，没省下更要直说
 *
 * 两次实测都是净增（`12796 → 13415`、`15288 → 15459`），而那句话的措辞让它读起来
 * 像是成功了。净增是真实存在的一种结局：摘要比被折叠掉的内容还长。发生它的时候
 * 必须说清楚**发生了什么、为什么、下一步该指望什么**，否则用户看到的是"压缩说它
 * 压了，可数字在涨"。
 */
function compactedMessage(result: Extract<CompactionResult, { status: 'completed' }>): string {
  const saved = result.tokensBefore - result.tokensAfter;
  const head = `已归纳早期对话为摘要，上下文占用 ${counted(result.tokensBefore)} → ${counted(
    result.tokensAfter,
  )} token`;
  return saved > 0
    ? `${head}（省下 ${counted(saved)}）。`
    : `${head}——**没有省下**：归纳出的摘要比被它取代的那段对话还长（多 ${counted(
        -saved,
      )} token）。当前占用的大头在保留窗口之内，压缩对它无能为力；` +
        '要么把保留窗口调小，要么这条会话已经接近它能承载的上限。';
}

/** 把结局翻译成一条宿主看得懂的通知。成功也要说——见文件头第 3 条。 */
function announce(emit: ((event: AgentEvent) => void) | undefined, result: CompactionResult): void {
  if (result.status === 'completed') {
    emit?.({
      type: 'notice',
      // 没省下不是 `info`：它要求用户做点什么（调窗口、开新会话），而 `info` 不会。
      level: result.tokensAfter < result.tokensBefore ? 'info' : 'warn',
      code: 'topos.context.compacted',
      message: compactedMessage(result),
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
  const { threshold, keepRecent, keepTokens } = validate(options);
  const trigger = Math.ceil(threshold * options.limitTokens);
  const estimate = (messages: readonly Parameters<typeof estimateContextTokens>[0][number][]) =>
    estimateContextTokens(messages, options.includeReasoning).estimatedTokens;

  return options.bus.use(AGENT_PRE_STEP, async (payload, next) => {
    try {
      const records = await options.log.records();
      let history = deriveMessages(
        options.log.sessionId,
        records,
        options.audience === undefined ? {} : { audience: options.audience },
      );
      if (estimate(history.messages) < trigger) {
        return next();
      }

      /*
       * **上限已经被端点证伪时不压。**
       *
       * 压缩是不可逆的——它把真实历史换成一段摘要。按一个**已知是错的**上限去做这件
       * 事，损失是实打实的，而收益是零：真实窗口还空着 99%。
       *
       * 实测那次：用户把窗口填成 10000，模型的真实窗口是 1,048,576，于是每一步都在
       * 折叠历史、每一步都喊快满了，而端点一直在如实回报"我这次吃了 13,423 个 token
       * 并且成功了"。两个数字摆在同一份日志里互相矛盾，却谁都没看它们一眼。
       *
       * **说出来而不是静默跳过**：静默的话，用户只会觉得"压缩时好时坏"，而那个填错的
       * 数字继续在别处（提醒、余量显示）说假话。
       */
      const contradiction = limitContradictionOf(records, options.limitTokens);
      if (contradiction !== undefined) {
        notice(options.emit, LIMIT_CONTRADICTED_CODE, limitContradictionMessage(contradiction));
        return next();
      }

      if (options.blobs !== undefined) {
        const reclaimed = await replaceHistoricalToolOutputs({
          log: options.log,
          blobs: options.blobs,
          budget: trigger,
          keepRecent,
          audience: options.audience,
          signal: options.signal,
          estimate,
        });
        if (reclaimed.stale === true) {
          return next();
        }
        if (reclaimed.committed > 0) {
          options.onHistoryRewritten?.();
        }
      }
      history = deriveMessages(
        options.log.sessionId,
        await options.log.records(),
        options.audience === undefined ? {} : { audience: options.audience },
      );
      if (estimate(history.messages) < trigger) {
        return next();
      }

      const candidateSeq = candidateSeqOf(history.messages, { keepRecent, keepTokens }, (message) =>
        estimate([message]),
      );
      if (candidateSeq <= 0) {
        /*
         * 保留窗口就是全部——**只剩最后那一条，而它自己就超了预算**。压缩帮不上忙，
         * 但这件事必须说出来：静默的话，宿主只会看到一次「上下文超限」，
         * 完全不知道压缩试过且无能为力。
         */
        notice(
          options.emit,
          AUTO_COMPACT_NOTHING_CODE,
          `上下文估算已越过 ${counted(trigger)} token，但没有可以安全折叠的早期对话` +
            '——占用几乎全在最后一条消息里（一次超长的输出或一份贴进来的大文件）。' +
            '压缩对这种形状无能为力；这一步大概率会超限，开一条新会话更省事。',
        );
        return next();
      }

      const result = await compactSession({
        log: options.log,
        llm: options.llm,
        model: options.model,
        thinking: options.thinking,
        lifecycleId: options.lifecycleId,
        candidateSeq,
        ...(options.audience === undefined ? {} : { audience: options.audience }),
        estimateTokens: (derived) => estimate(derived.messages),
        ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      if (result.status === 'completed') {
        // **先认账再报喜**：这一下不做，本步的模型调用就撞守卫（见 `onHistoryRewritten`）。
        options.onHistoryRewritten?.();
      }
      announce(options.emit, result);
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
