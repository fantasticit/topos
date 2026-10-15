/**
 * 上下文管理的**装配配置**：一份形状，加从运行配置里把它取出来的那一句。
 *
 * 这份形状此前叫 `AgentContextConfig`，长在 core 的 `composition/agent.ts` 上。
 * 搬过来之后 core 的 `AgentConfig` 少了一个字段，多了一个不透明的 `extensions` 口袋
 * （理由写在 core 的 `ToolSuiteConfig.extensions` 上：拦截器注册在**进程级**表上，
 * 一次注册服务所有运行，所以"这次运行按什么阈值压"只能随本次运行的配置走）。
 */
import type { ContextLimitSource, PressureHistorySource } from './pressure.js';

/**
 * 上下文管理装在 `AgentConfig.extensions` 里的键。
 *
 * **导出成常量**：组合根引它而不是抄字面量——抄错的后果是整块上下文管理安静地不装，
 * 而现象是一次长任务照旧撞上限而死，没有任何一处报错。
 */
export const CONTEXT_CONFIG_KEY = 'topos.context';

/**
 * 溢出策略（`spill`）装在 `extensions` 里的键。
 *
 * **与压缩分开一个键**，因为它们的默认值相反：溢出**默认装上**（不装的话一次
 * `yes` 就能把上下文撑爆，那不是部署方该默认承担的风险），压缩**默认不装**
 * （它改写模型看到的历史，替宿主选任何一档都是替它背锅）。合成一个键就得在
 * "整块缺省"与"某一半缺省"之间编一套隐式规则。
 */
export const SPILL_CONFIG_KEY = 'topos.spill';

/**
 * `70-context.md` 那一节的装配标志名。
 *
 * 节里写着 `when: compaction`，而 `promptFlagsOf` 已经不认识这个标志了（能力块搬走时
 * 把自己那一行删掉）。组合根经 `promptContext.flags` 递进去，值是"这次装没装自动压缩"
 * ——`notify` 那一档不给真值：那一节讲的是"运行时会替你压缩历史"，只发提醒时说这句话
 * 就是骗模型。值由 owner 与配置口袋在同一次 run materialization 中产出。
 */
export const CONTEXT_PROMPT_FLAG = 'compaction';

/**
 * 上下文管理的装配配置。**整块可缺省即整块不装**——不给上限就没有任何一条策略会说话。
 *
 * `mode` **必填、无缺省**：owner 只有同时拿到真实窗口与
 * `automaticModelHistoryRewrite === true` 的通用策略时才选 `auto`；其余一律 `notify`。
 */
export interface ContextConfig {
  /**
   * 上下文上限（token）。真实值来自本轮主模型事实；事实缺席时 owner 使用明确标为
   * `assumed` 的保守值，且该值永远只能驱动提醒，不能驱动压缩。
   */
  readonly limitTokens: number;
  /**
   * 上面那个数是谁说的：部署方真给了，还是组合根在不知道时取的保守假定值。
   * **缺省 `configured`**，理由与形状见 `pressure.ts` 的 `ContextLimitSource`。
   *
   * 假定值**只配驱动提醒，不配驱动压缩**：压缩按 `阈值 × 上限` 遮蔽真历史，而
   * 假定值可能差一个数量级——照着一个猜出来的数去折叠用户的对话，是这块能力
   * 能犯的最坏的错。这条判定只在 owner 的 run contribution 中做一次。
   */
  readonly limitSource?: ContextLimitSource | undefined;
  /** `auto` = 越阈就压；`notify` = 只发提醒，压不压由宿主决定。 */
  readonly mode: 'auto' | 'notify';
  /**
   * 运行时实例标识（一个进程/一次运行时实例一个）。锁据它判定未闭合的压缩
   * 是「正在进行」还是「孤儿」，因此**多实例部署下必须逐实例不同**。
   * 由 owner 在 contribution generation 建立时生成；同一 generation 稳定，热重载后的
   * 新 generation 必须不同，旧锁才会被识别为孤儿。
   */
  readonly lifecycleId: string;
  /** 自动压缩的触发比例，缺省 `DEFAULT_AUTO_COMPACT_THRESHOLD`。 */
  readonly threshold?: number | undefined;
  /** 提醒的档位（可多档），缺省 `DEFAULT_PRESSURE_THRESHOLDS`。 */
  readonly thresholds?: readonly number[] | undefined;
  readonly keepRecentEvents?: number | undefined;
  /** 生成摘要用的模型，缺省与主对话同一个。摘要是便宜活，换个小模型很常见。 */
  readonly summaryModel?: string | undefined;
  /**
   * 临近提醒读历史的那条路。**缺省是拦截点载荷里那一份**——这一步真正要发出去的内容。
   *
   * 它此前的缺省是"现读日志再投影"，而那与"实际发出去的那一份"之间有一条缝：
   * 本步刚认领的输入还没落盘，于是一句超长的粘贴要等下一步才算得上。给它只为用例，
   * 或者为宿主做假设性估算（"压缩之后会变成什么样"）。
   */
  readonly history?: PressureHistorySource | undefined;
}

/** 溢出策略的配置。**整块缺省即按默认装上**，给 `false` 才是不装。 */
export interface SpillConfig {
  /**
   * `false` 表示不装溢出策略——工具输出原样进上下文。
   *
   * 正当理由只有一个：宿主自己接管了截断（例如换成远程存储的实现）。
   * 关掉它而不接管，一次 `yes` 就能把上下文撑爆。
   */
  readonly enabled?: boolean | undefined;
  /**
   * 单条工具结果进上下文的字符上限，缺省 `DEFAULT_TOOL_OUTPUT_LIMIT`。
   *
   * 它配的是**溢出策略**而不是某个工具：截断挂在 `tools.post-execute` 上，
   * 工具一律返回全文（`spill-policy.ts`）。
   */
  readonly outputLimit?: number | undefined;
}

interface ExtensionCarrier {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

function bagOf(
  config: ExtensionCarrier,
  key: string,
): Readonly<Record<string, unknown>> | undefined {
  const raw = config.extensions?.[key];
  return typeof raw === 'object' && raw !== null
    ? (raw as Readonly<Record<string, unknown>>)
    : undefined;
}

/**
 * 从一次运行的配置里取出上下文管理那一份。**认不出就是没装**。
 *
 * 校验只到"是个对象"为止，更深的校验留给 `attachAutoCompaction` 的装配期检查
 * （非法阈值在那里抛 `RangeError`，且那是对的——它该炸在装配时，而不是几小时后
 * 第一次逼近上限时炸在一次真实运行里）。这里再抄一遍就是第二份会漂移的判定。
 */
export function contextConfigOf(config: ExtensionCarrier): ContextConfig | undefined {
  return bagOf(config, CONTEXT_CONFIG_KEY) as ContextConfig | undefined;
}

/** 从一次运行的配置里取出溢出那一份。**没给也是合法的**：那时按默认装上。 */
export function spillConfigOf(config: ExtensionCarrier): SpillConfig {
  return (bagOf(config, SPILL_CONFIG_KEY) as SpillConfig | undefined) ?? {};
}
