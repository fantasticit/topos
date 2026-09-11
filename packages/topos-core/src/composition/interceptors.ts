/**
 * 组合根 · **一次运行的拦截器注册表**（`topos-pluggable-core` D6）。
 *
 * ## 为什么要有这张表
 *
 * 此前这份顺序是 `createAgent().start()` 里的一个数组字面量：
 * `outputCollector → spill → context → work → memory → subagent`。数组字面量当作
 * 定序机制有两个毛病，一个已经咬人了：
 *
 *  1. **能力块外置之后顺序会变成"谁先 import"**——那不是一个可以审查的东西；
 *  2. **它今天就已经错了**：记忆注入排在上下文估算**之后**，于是本步注入进去的记忆
 *     不计入本步的预算，要等下一步才算。压缩因此可能晚触发一整步，而"晚一步"
 *     恰恰发生在最接近上限的时候。
 *
 * 裁决：**显式 `order` 数字段**，与 `prompt/section.ts` 的 order 同一形态（那套已经
 * 跑了很久）。上面那个 bug 是它的第一个验证案例——`RUN_INTERCEPTOR_ORDERS` 把三条
 * 注入全部排在上下文管理之前，用例
 * （`test/composition/interceptor-order.test.ts`）钉住这条不变量。
 *
 * ## 为什么 core 自带的那一条也在这个文件里
 *
 * 与 `session/model-visible.ts` 同一条理由：注册表与它的内置项分家，就会出现
 * "谁先被 import 决定表里有没有东西"的加载顺序地雷，而地雷不会有任何东西报错。
 * 顺带的好处是 `agent.ts` 从此**不认识拦截器清单**——加一个能力块不必再改它，
 * 这正是本次改造的验收点：七条实现**全部**搬进了各自的插件包（最后一条是约定输出
 * 目录的收录，随交付面进了 `@topos/plugin-artifact`），本文件因此只剩注册表本身，
 * 而 `agent.ts` 一个字都不用改。
 *
 * ## 它不是绕开组合根的路
 *
 * 拦截器拿到的是**已经装配好的** `RunContext` 与 `AgentConfig`，它自己造不出任何接缝
 * （`test/composition/seam-construction.test.ts` 那两道闸一个字没动）。能力块能做的
 * 只有"在既有的运行上挂一条策略"。
 */
import type { CacheBaseline } from '../model/index.js';
import { combineDisposers, createDisposer, type Disposer } from '../registry/index.js';

import type { AgentConfig } from './agent.js';
import type { RunContext } from './run.js';

/**
 * 一条拦截器拿得到的东西：**已装配好的运行与本次装配的配置**，仅此而已。
 *
 * 此处曾有一个自述为"过渡"的 `subagents` 字段，它的注释预言「子代理外置之后它会
 * 自己注册一条拦截器，这个字段随之消失」。**它消失了，但不是靠外置**——靠的是
 * `composition/agent-extensions.ts` 那个注册点：子代理面在装配点被造出来一次，
 * 顺手交出一条**闭着那个实例**的运行级拦截器，于是这张表上不必再留一个只为一块
 * 能力开的洞。那个文件的头部写着这个"环"为什么其实不是环。
 */
export interface RunInterceptorContext {
  readonly run: RunContext;
  readonly config: AgentConfig;
  /**
   * 本次运行那个模型客户端的缓存基线，**只够用来承认一次合法的前部变更**。
   *
   * 它不是"又一个只为一块能力开的洞"（上面那个 `subagents` 是），而是这张表上
   * **唯一一条改写历史的拦截器**（自动压缩，order 25）与持有基线的人之间的通路：
   * 压缩把最早那一段换成摘要，守卫看到的却只是"第 1 段被改写了"，于是抛
   * `MODEL_CACHE_PREFIX_MUTATED` 把这一步打死——而那个码归 `fatal`，一次都不重试。
   * 现象是：对话一长到触发阈值，自动压缩每次都把当前这一步炸掉。
   *
   * **必填但可为 `undefined`**：给的是 `CacheBaseline | undefined` 而不是可选字段，
   * 于是"这次装配没有缓存基线"必须被写出来一次，而不是靠忘了写来表达。
   */
  readonly cache: CacheBaseline | undefined;
}

/** 一条挂在运行上的拦截器。 */
export interface RunInterceptor {
  /** 全局唯一。重复注册被拒——两份同名拦截器谁在跑是答不出来的问题。 */
  readonly id: string;
  /**
   * 越小越先跑。**显式声明**，不靠注册顺序。
   *
   * 瀑布链按注册顺序展开，而 `attachRunInterceptors` 按 order 排序之后才逐个注册，
   * 于是"链上谁在外层"这件事由数字回答，可以被 review、可以被用例钉住。
   */
  readonly order: number;
  /** 挂上去，返回撤销句柄；这次装配不需要它时返回 `undefined`。 */
  attach(context: RunInterceptorContext): Disposer | undefined;
}

/**
 * 一次运行上九条拦截器的 order —— **座次表**。**留出间隔**，让能力块插得进来。
 *
 * ## 为什么表还在 core，而其中八行的实现已经不在了
 *
 * `spill` / `context-compaction` / `memory-injection` / `context-pressure` 由
 * `@topos/plugin-context` 与 `@topos/plugin-memory` 注册，`work-injection` 由
 * `@topos/plugin-work` 注册，`output-collector` 由 `@topos/plugin-artifact` 注册，
 * `subagent-inbox` 由 `@topos/plugin-subagent` 在装配点交出来（见文件末），
 * **core 只自带与能力无关的那一条（`language-reminder`）**。
 * 但**它们之间的相对次序不是任何一个包自己的事**——那是一条跨包的约束（见下），
 * 而跨包的约束放进任一包都会立刻变成两份可以各自漂移的真相。`registerRunInterceptor`
 * 收的是一个**任意数字**，插件当然可以自带；这张表只是"随 core 一起发的那几块坐哪"，
 * 是给人裁冲突用的公示，不是 core 认识那几个能力块。
 *
 * ## 上下文管理为什么被拆成两条
 *
 * 它此前是一条（同一个 `attach` 同时装提醒与自动压缩），于是"压缩在哪"与"估算在哪"
 * 被绑成同一个位置——而这两件事要的位置**恰好相反**：
 *
 *  - **压缩必须排在注入之前**。它遮蔽历史，而记忆注入的幂等判据是"这一行现在还看得见
 *    吗"。反过来排的话：注入器看到记忆还可见 → 不重发 → 压缩随即把它遮蔽掉 →
 *    **这一步发给模型的历史里没有记忆**，要等下一步才补回来。这不是推演，是实测到的回归。
 *  - **估算必须排在注入之后**。它报的是"这一步即将发出去的历史有多大"，漏掉本步刚
 *    注入的东西，报出来的就是上一步那份——这正是 D6 点名的那个 bug。
 *
 * 拆开之后两条各自站到该站的位置上。**这正是显式 order 换来的东西**：数组字面量
 * 表达不了"同一块能力的两半要分开排"，因为它们本来就是同一个 `attach` 调用。
 *
 * ## 如实说的残留
 *
 * 自动压缩**触发判定**用的仍然是注入之前那份历史，因此它比实际发出去的少算了本步的
 * 注入量（一条记忆 + 一份工作项视图，量级是几百 token）。外置之后重新评估过一次，
 * 结论不变：消掉它就得把压缩挪到注入之后，而那会把上面那条回归换回来。
 * 缺省阈值留的两成余量正是给这类误差站的地方，理由记在 `@topos/plugin-context` 里。
 */
export const RUN_INTERCEPTOR_ORDERS = Object.freeze({
  'output-collector': 10,
  spill: 20,
  'context-compaction': 25,
  'work-injection': 30,
  'memory-injection': 40,
  'subagent-inbox': 50,
  /*
   * **语言提醒排在三条注入之后**（工作项 30、记忆 40、子代理收件箱 50）：先后由 seq
   * 决定（谁最后写事件谁排后面），而这条约束的全部意义就在位置上——提醒要贴着这一轮的
   * 用户消息，不是待在几千 token 之前的系统提示里（理由与 907 条实测分布见
   * `session/language-reminder.ts`）。
   *
   * **它与估算（60）之间没有约束**。此处原本写着「必须在估算之前」——那是编的：
   * 估算挂在 `agent/request` 上（`@topos/plugin-context` 的 `pressure.ts`），而这一条
   * 挂在 `agent/pre-step`，两个不同事件上的处理器之间 order 数字根本不产生先后关系，
   * 同一步里 pre-step 永远先跑。独立评审实测证伪。
   */
  'language-reminder': 55,
  'context-pressure': 60,
  'memory-organizer': 70,
});

/**
 * 一条拦截器从哪来：**内置**（随 core 一起发的那九条，其中八条的实现分住在各插件包里、
 * 但它们的座次由上面 `RUN_INTERCEPTOR_ORDERS` 那张公示表给），还是**插件贡献**
 * （第三方通过 `addRunInterceptor` 注册面递进来的）。与 `prompt/section.ts` 的
 * `SectionOrigin` 同一形态——那道闸已经在提示词节这一侧跑了很久。
 */
export type RunInterceptorOrigin =
  { readonly kind: 'core' } | { readonly kind: 'plugin'; readonly plugin: string };

export const CORE_INTERCEPTOR_ORIGIN: RunInterceptorOrigin = Object.freeze({ kind: 'core' });

/** order 的允许区间：一对闭区间端点，`max` 允许为 `+Infinity`（不设上界）。 */
export interface InterceptorOrderRange {
  readonly min: number;
  readonly max: number;
}

/**
 * 插件贡献的拦截器允许区间（design `topos-plugin-open-surface` 第六节）：
 * 严格高于内置九条里最大的 order（`memory-organizer`，70），**不设上界**——
 * 拦截器不像提示词节要给"收尾节"留位，插件想插在多后面都不会撞到内置的座次。
 */
export const PLUGIN_INTERCEPTOR_ORDER_RANGE: InterceptorOrderRange = Object.freeze({
  min: 100,
  max: Number.POSITIVE_INFINITY,
});

/**
 * 越界即拒绝，并把插件 id、越界的 order、允许区间一并写进错误信息——只说"不行"
 * 帮不到插件作者。**内置拦截器不受这道闸约束**：它们的座次由 `RUN_INTERCEPTOR_ORDERS`
 * 那张公示表给，范围 10–70，本来就低于插件区间的下界。
 */
function assertInterceptorOrderAllowed(entry: RunInterceptor, origin: RunInterceptorOrigin): void {
  if (origin.kind === 'core') {
    return;
  }
  const { min, max } = PLUGIN_INTERCEPTOR_ORDER_RANGE;
  if (entry.order >= min && entry.order <= max) {
    return;
  }
  throw new TypeError(
    `插件 ${origin.plugin} 贡献的拦截器 ${entry.id} 声明 order=${entry.order}，超出允许区间 [${min}, ${max}]；` +
      `插件拦截器必须让出 order < ${min} 给内置那几条（10–70），拦截器改写每一条进模型的消息，越到内置座次中间没有任何一处会报错`,
    { cause: { id: entry.id, plugin: origin.plugin, order: entry.order, allowed: { min, max } } },
  );
}

const interceptors = new Map<string, RunInterceptor>();

/**
 * 登记一条拦截器。返回幂等的撤销句柄。
 *
 * `origin` 缺省即**内置**——仓内那几条（以及测试里模拟它们的样本）今天都是这么调的，
 * 换成插件贡献必须显式传 `{ kind: 'plugin', plugin: <id> }`，此时 order 越出
 * `PLUGIN_INTERCEPTOR_ORDER_RANGE` 当场拒绝。
 */
export function registerRunInterceptor(
  entry: RunInterceptor,
  origin: RunInterceptorOrigin = CORE_INTERCEPTOR_ORIGIN,
): Disposer {
  assertInterceptorOrderAllowed(entry, origin);
  if (interceptors.has(entry.id)) {
    throw new TypeError(`拦截器 ${entry.id} 已经登记过了；两份同名拦截器谁在跑是答不出来的问题。`);
  }
  interceptors.set(entry.id, entry);
  return createDisposer(() => {
    if (interceptors.get(entry.id) === entry) {
      interceptors.delete(entry.id);
    }
  });
}

/** 已登记的拦截器，按 (order, id) 排序。id 兜底是为了让同 order 的结果可复现。 */
export function runInterceptors(): readonly RunInterceptor[] {
  return [...interceptors.values()].sort((left, right) =>
    left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order,
  );
}

/**
 * 已注册的与本次运行带来的合成一队，**按同一份 order 排**，重名当场拒绝。
 *
 * 「两份同名拦截器谁在跑是答不出来的问题」这句话此前只由全局注册表守着。多开一条
 * 进场通道（`composition/agent-extensions.ts` 的运行级拦截器）而不把这道闸带过去，
 * 等于把它降级成一句自愿遵守的建议。
 */
function seatedInterceptors(extra: readonly RunInterceptor[]): readonly RunInterceptor[] {
  const seen = new Set<string>();
  const all = [...runInterceptors(), ...extra];
  for (const entry of all) {
    if (seen.has(entry.id)) {
      throw new TypeError(
        `拦截器 ${entry.id} 在这次运行上出现了两次；两份同名拦截器谁在跑是答不出来的问题。`,
      );
    }
    seen.add(entry.id);
  }
  return all.sort((left, right) =>
    left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order,
  );
}

/**
 * 把全部拦截器按 order 挂到这次运行上，返回一次性摘干净的句柄。
 *
 * **跑完必须摘**：拦截器注册在**进程级**总线上，一个跑几小时的宿主不摘的话会攒下
 * 几千个指向已结束运行的钩子。
 *
 * `extra` 是**随本次运行来去**的那些（派生运行的注册点交出来的）。它们与全局注册的
 * 那些排进同一份 order——分成两队的话，"链上谁在外层"就退回 D6 之前的形态：一半由
 * 数字定、一半由"是谁贡献的"定，而后者没有任何地方写着。
 */
export function attachRunInterceptors(
  context: RunInterceptorContext,
  extra: readonly RunInterceptor[] = [],
): Disposer {
  const attached = seatedInterceptors(extra)
    .map((entry) => entry.attach(context))
    .filter((disposer): disposer is Disposer => disposer !== undefined);
  return combineDisposers(...attached);
}

/*
 * **core 自己一条拦截器都不注册了。**
 *
 * 上面那张表因此纯粹是一份**公示**：七条的实现分别住在 `@topos/plugin-context`
 * （溢出、自动压缩、临近提醒）、`@topos/plugin-memory`（记忆注入）、
 * `@topos/plugin-work`（工作项注入）、`@topos/plugin-subagent`（收件箱，运行级）与
 * `@topos/plugin-artifact`（约定输出目录的收录）。最后那一条是本次搬走的——
 * 它此前是这个文件里唯一剩下的实现，随交付面整块进了产物插件。
 *
 * **座位留在这里不是遗留**：相对次序是一条**跨包**的约束（收录器排在最外层，
 * `await next()` 之后才扫，看到的必须是这一轮所有拦截器跑完之后的目录状态），
 * 而跨包的约束放进任一包都会立刻变成几份可以各自漂移的真相。`registerRunInterceptor`
 * 收的是一个**任意数字**，插件当然可以自带；这张表只是"随 core 一起发的那几块坐哪"。
 */
