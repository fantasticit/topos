/**
 * 组合根 · **派生运行的注册点**（`topos-pluggable-core` TaskList #12）。
 *
 * ## 那个"环"是什么，以及它其实不是环
 *
 * `RunInterceptorContext` 上那个派生执行专用字段 从落地那天起就写着自己是过渡字段：「派生运行外置
 * 之后它会自己注册一条拦截器，这个字段随之消失」。**而派生运行注册不了那条拦截器**：
 * 它的收件箱钩子要一个只有 `createAgent` 里才造得出来的 suite；那个 suite 的**工具**
 * 又必须并回 `createAgent` 的工具表；工具表要在 `expertScoped` 之前定型。看上去像是
 * 三样东西互相咬住。
 *
 * 把值的依赖画出来就知道不是：
 *
 *     createToolSuite ─→ 派生执行 suite ─┬─→ tools（并回工具表，在 expertScoped 之前）
 *                                        ├─→ attach()（收件箱钩子）
 *                                        └─→ registry.waitFor()（收场时等）
 *
 * **一条边都没有指回去，是一条直线。** 成员那一路（认领源 + `settleMembers`）与
 * 条目那一路（起跑前收孤儿）同理。真正的约束是**求值时机**：一个扩展要在这条直线
 * 中间那个点上被求值**一次**，同时交出上游要的东西（工具）与下游要的东西（钩子）；
 * 而今天的两个扩展面各自钉死在那个点的两侧——
 *
 *  - `toolExtensions` 在 `createToolSuite` **内部**求值。那时 suite 还不存在
 *    （`knownToolNames` 那个 `let assembled` 闭包就是这件事的证据），而且它的返回
 *    类型是 `readonly Tool[]`，表达不出"注册一个收场钩子"。
 *  - `attachRunInterceptors` 在 `start()` 里求值。那时工具表早就定型了。
 *
 * 所以**把 `toolExtensions` 的返回类型改宽解不开这个环**——它不是不够宽，是站错了
 * 位置。解法是**两阶段装配**：第一阶段在 `createAgent` 里、`expertScoped` 之前把
 * 扩展求值一次，拿回一份"安装结果"；第二阶段各条钩子在自己该响的时候响。
 * 站到那个点上之后，"环"自己就没了——`RunInterceptorContext` 上那个派生执行专用字段 随之删除，
 * 与它自己的注释预言的一字不差。
 *
 * ## 一次安装能交出五样东西，判据都是同一条
 *
 * 判据仍是 `ToolExtensionContext` 定型时用的那一条：**重新造一份就会错的东西才进来**。
 * 逐样走一遍（每一样今天都有真实消费者，没有一样是为"将来可能有人要"开的）：
 *
 * | 交出什么 | 今天谁在用 | 重新造一份会怎样 |
 * |---|---|---|
 * | `tools` | 派生执行插件的三个工具 | 另造一个 suite 就是另一本账本、另一个收件箱 |
 * | `interceptors` | 派生运行的收件箱钩子 | 排空的必须是**报告落进去的那一个**收件箱 |
 * | `settle` | 各派生执行插件的账本与名册 | 等的必须是**派出去的那一份**名册 |
 * | `claim` | 派生执行收场后的唤醒 | 认领源读的必须是执行体登记的那一份名册 |
 * | `prepare` | 能力 owner 起跑前收孤儿作业 | 起跑前的异步动作，四个拦截点一个都表达不了 |
 *
 * 五样共用一次安装、而不是拆成五个注册表，理由正是上面那张图：**它们出自同一个实例**。
 * 拆开就等于让贡献方自己想办法把同一个对象递到五个地方去，而"没递成同一个"这件事
 * 不会有任何一处报错。
 *
 * ## 顺序：没有 `order` 字段，且这是有理由的
 *
 * 拦截器那一路的次序由**返回的 `RunInterceptor` 自己带的 `order`** 回答（D6 那套
 * 一个字没动，运行级与全局注册的那些排进同一份 order）。其余四样按**数组顺序**，
 * 而那张数组是组合根手写的字面量，一眼看得全。再给扩展本身加一个 `order` 数字，
 * 解决的是"某两块外置能力谁先求值"——**今天没有任何一对扩展在这一点上互相看得见**
 * （工具表不重叠、收场都只是 `await`），按本仓的反投机性纪律不加。
 *
 * ## core 自己一条都不带了
 *
 * 这里曾经有 `BUILTIN_AGENT_EXTENSIONS` 三条（起跑前收孤儿作业、派生运行面、成员名册）。
 * 三块外置之后它们分别由对应能力 owner 提供，由组合根经
 * `AgentConfig.agentExtensions` 显式装配。这个文件因此只剩**注册点本身**——那正是
 * 本次改造的验收点：加一种派生运行不必再改 core 一个字。
 */
import type { ClaimSource } from '../loop/index.js';
import type { Tool } from '../tools/index.js';

import type { AgentConfig } from './agent.js';
import type { RunInterceptor } from './interceptors.js';
import type { RunContext } from './run.js';
import type { ToolSuite } from './tools.js';

/**
 * 一次安装拿得到的东西。
 *
 * 与 `ToolExtensionContext` / `RunInterceptorContext` 是同一个形状、同一条纪律：
 * 拿到的一律是**已经装配好的**东西，扩展自己造不出任何接缝
 * （`test/composition/seam-construction.test.ts` 那两道闸一个字没动）。
 *
 * `suite` 是这里唯一比拦截器多出来的那一样，判据就是本文件头那张表的第一行：
 * 它握着这次装配真正在用的工具表与**包过两层的**条目存储，另造一份就是另一套基线。
 */
export interface AgentExtensionContext {
  readonly run: RunContext;
  readonly config: AgentConfig;
  readonly suite: ToolSuite;
}

/** 一次安装的结果。五样全可缺——**缺省就是这次不装，不是错误**。 */
export interface AgentInstallation {
  /**
   * 并进本次运行工具表的工具。**并在 `expertScoped` 之前**，因此专家白名单裁得到
   * 它们——反过来正是 `agent.ts` 里记着的那个缺口（白名单只裁了前面几个槽）。
   */
  readonly tools?: readonly Tool[] | undefined;
  /**
   * 随本次运行来去的拦截器。与全局注册的那些**排进同一份 order**，
   * 且同样不许与已注册的重名。
   */
  readonly interceptors?: readonly RunInterceptor[] | undefined;
  /** 起跑之前跑一次。**失败要不要挡起跑由贡献方自己决定**——它比这一层更清楚。 */
  prepare?(): Promise<void>;
  /** 包住认领源。约定是**先问 `base`**：起始输入与宿主排的队仍然是它说了算。 */
  claim?(base: ClaimSource): ClaimSource;
  /** 收场前等自己派出去的人。**排在摘钩子之前**。 */
  settle?(): Promise<void>;
}

/** 一条派生运行扩展。返回 `undefined` 即这次整块不装。 */
export type AgentExtension = (context: AgentExtensionContext) => AgentInstallation | undefined;

/** 全部安装结果的合并视图。`createAgent` 只跟它打交道，不认识任何一条扩展。 */
export interface InstalledAgentExtensions {
  readonly tools: readonly Tool[];
  readonly interceptors: readonly RunInterceptor[];
  /**
   * 逐条起跑。某一条抛错时，先收场**已经起跑的那几条**（`prepare` 已成功的；没有 `prepare` 的轮到它即算），
   * 再上抛——抛错者自己与没轮到的不收场。
   */
  prepare(): Promise<void>;
  claim(base: ClaimSource): ClaimSource;
  /** 逐条收场，**彼此隔离**：一条抛错不跳过其余，跑完再汇总上抛（见 `combine`）。 */
  settle(): Promise<void>;
  /**
   * `prepare` 已成功、主循环还没接管 `settle` 时起跑失败：收场已起跑的那几条，再把 `error` 上抛
   * （收场也出错时一起汇总）。**永不正常返回**。
   */
  abandon(error: unknown): Promise<never>;
}

/** 逐条调 `settle`，彼此隔离；返回收集到的错误（按调用顺序）。 */
async function settleEach(installations: readonly AgentInstallation[]): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (const one of installations) {
    try {
      await one.settle?.();
    } catch (error: unknown) {
      errors.push(error);
    }
  }
  return errors;
}

/*
 * 汇总错误的 `message` 会被宿主原样送到界面（错误帧与失败原因），读者是用户：只说发生了什么与
 * 下一步，不写这一层的内部叫法；逐条原因在 `errors` 里（起跑失败那一种另把起跑错误放进 `cause`），
 * 留给日志与诊断。
 */
const SETTLE_FAILED_MESSAGE = '本次运行结束时，有多项后续处理未能完成。请重新发送消息重试。';
const START_FAILED_MESSAGE = '本次运行未能开始，清理准备工作时也遇到了问题。请重新发送消息重试。';

/** 一个错误原样返回，多个汇总成 `AggregateError`——不吞任何一个。首项单列，类型上保证非空。 */
function combine(
  first: unknown,
  rest: readonly unknown[],
  message: string,
  cause?: unknown,
): unknown {
  if (rest.length === 0) {
    return first;
  }
  return new AggregateError([first, ...rest], message, cause === undefined ? {} : { cause });
}

/** 起跑失败：收场已起跑的那几条，再把起跑错误（连同收场错误）上抛。 */
async function failStart(error: unknown, started: readonly AgentInstallation[]): Promise<never> {
  const errors = await settleEach(started);
  throw combine(error, errors, START_FAILED_MESSAGE, error);
}

/**
 * 第一阶段：把扩展逐条求值，合并成一份安装结果。
 *
 * **只求值一次**：贡献方在这一刻造出它的实例（账本、收件箱、名册），随后交出去的
 * 五样东西全部闭着同一个实例。这正是这个注册点存在的全部理由。
 */
export function installAgentExtensions(
  context: AgentExtensionContext,
  extensions: readonly AgentExtension[],
): InstalledAgentExtensions {
  const installed = extensions
    .map((extend) => extend(context))
    .filter((one): one is AgentInstallation => one !== undefined);
  // `prepare` 与 `settle` 成对：记下谁已经起跑，起跑半途失败时只收场这几条。
  const started: AgentInstallation[] = [];
  return Object.freeze({
    tools: Object.freeze(installed.flatMap((one) => one.tools ?? [])),
    interceptors: Object.freeze(installed.flatMap((one) => one.interceptors ?? [])),
    async prepare(): Promise<void> {
      for (const one of installed) {
        try {
          await one.prepare?.();
        } catch (error: unknown) {
          return failStart(error, started);
        }
        started.push(one);
      }
    },
    claim(base: ClaimSource): ClaimSource {
      return installed.reduce<ClaimSource>((claim, one) => one.claim?.(claim) ?? claim, base);
    },
    async settle(): Promise<void> {
      const errors = await settleEach(installed);
      if (errors.length > 0) {
        throw combine(errors[0], errors.slice(1), SETTLE_FAILED_MESSAGE);
      }
    },
    abandon(error: unknown): Promise<never> {
      return failStart(error, started);
    },
  });
}
