/**
 * **一次运行的入参契约**，以及本宿主对轮数的那一个决定。
 *
 * 单独成文件不是为了凑行数：这份接口是两侧的**共同边界**——
 * `runtime-capabilities.ts` 读它来决定装哪些能力，`runtime-run-body.ts` 读它来开运行层。
 * 放在其中任何一侧，另一侧就得反向 import 那一侧的实现，于是"改装配"与"改运行体"
 * 会互相牵动。契约独立，两边才各自换得动。
 *
 * 这里**不放任何逻辑**，只有类型与一个常量。
 */
import type {
  BoundaryGuard,
  ChatModelDefaults,
  KernelPluginExpertContribution,
  ProcessContext,
  PromptDirectory,
  RunContext,
  SandboxEnforcement,
  SandboxMode,
  SessionContext,
  ToolExtension,
} from '@topos/core';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import type { EnvTable } from './config.js';
import type { CliPluginGeneration } from './plugin-generation.js';

/** 运行层生命周期的两个时刻。**释放那一刻要能被看见**，否则漏掉释放不会有人发现。 */
export type RunPhase = 'opened' | 'released';

export interface TurnRunOptions extends Pick<
  ChatModelDefaults,
  'temperature' | 'topP' | 'maxOutputTokens'
> {
  /** 本轮挂在哪个会话上。**由调用方持有**——持续会话里它跨轮复用。 */
  readonly session: SessionContext;
  readonly runId: string;
  readonly modelName: string;
  readonly prompt: string;
  readonly sandboxMode: SandboxMode;
  readonly requiredEnforcement: SandboxEnforcement;
  /** 非交互运行不得产生一个没有人能回答的审批请求。 */
  readonly unattended?: boolean | undefined;
  readonly maxTurns?: number | undefined;
  /**
   * 边界判定器。**不给即这次运行不产生任何权限审批**（core 的 design D7）。
   *
   * 它必须从这里穿下去，而不是在本文件里就地造一张表：边界的定义是部署方的事。
   */
  readonly boundary?: BoundaryGuard | undefined;
  /**
   * 时钟。传下去是为了让**运行索引里的起跑时刻**也归它管——
   * 不传，`beginRun` 取真实 `Date.now()`，于是注入了时钟的调用方会发现
   * 自己控制得了运行标识却控制不了索引里的时刻，那种半确定最难查。
   */
  readonly now?: (() => number) | undefined;
  /**
   * 运行上下文的生命周期观察口。
   *
   * 它存在的理由是**没有别的地方看得见**：core 的组合根刻意让上层不持有下层，
   * 于是"忘了释放运行上下文"不会让任何集合变大，只会在长会话里留下一串悬着的
   * 中止监听器。开与释放各报一次，调用方据此记账（见 `repl/types.ts` 的 `ReplLedger`）。
   */
  readonly observeRun?: ((phase: RunPhase, run: RunContext) => void) | undefined;
  /**
   * 环境表。**可选能力的开关从这里读**——不给即全部按缺省（全开）。
   *
   * 它必须穿到这一层：装哪些能力是一句关于本次部署的话，而组合根是唯一
   * 把这句话变成 `AgentConfig` 的地方。
   */
  readonly env?: EnvTable | undefined;
  /** 本轮所用模型档案的上下文窗口；切换模型时必须与模型名一起更新。 */
  readonly contextWindowTokens?: number | undefined;
  /** 统一插件运行时的通用贡献表。 */
  readonly pluginContributions?: PluginContributionRegistry | undefined;
  /** CLI 生命周期边界捕获的唯一插件 generation；存在时禁止从贡献表重新捕获。 */
  readonly pluginGeneration?: CliPluginGeneration | undefined;
  /**
   * 这个进程装起来的**内核级插件**贡献的工具（`bootCliKernelPlugins` 的返回值）。
   *
   * **按进程装一次，按运行递一次**：加载与 `activate` 发生在开进程之后、造 agent
   * 之前（它注册的工具要先在，模型才看得见），而工具贡献本身要在**装配之后**
   * 才求值——那时才拿得到这次运行的 `RunContext`。
   *
   * 不给即这个进程没装任何内核插件。**这不是缺省形态**，是"这台机器上没有插件"
   * 或"没人点过头"——两者在这里的结果一样，理由在留痕里各自说得清。
   */
  readonly pluginTools?: readonly ToolExtension[] | undefined;
  /**
   * 同一批插件贡献的**专家来源**（`bootCliKernelPlugins` 的返回值的另一半）。
   *
   * 与工具分成两个字段而不是一个"插件贡献"对象：它们进的是 `AgentConfig` 上完全
   * 不同的两处（工具进 `toolExtensions`，专家进子代理配置与那一节提示词的变量），
   * 合成一个只会让漏接其中一样看起来像接上了。
   *
   * 不给即这个进程没有任何插件贡献专家。
   */
  readonly pluginExperts?: readonly KernelPluginExpertContribution[] | undefined;
  /**
   * 同一批插件各自的**提示词标志**（`bootCliKernelPlugins` 的返回值的第三样）。
   *
   * **它与插件的提示词目录必须同进同出**：目录在 `openWorkspace` 那一刻拼进
   * `promptDirs`，标志在这里进 `promptContext.flags`。目录进了而标志没声明，
   * `assemblePrompt` 对 `when: plugin.<id>` 抛 `UNKNOWN_FLAG`，**整份系统提示词当场
   * 装不出来**；反过来只有标志没有目录不响，但那一节永远不在。
   *
   * 不给即这个进程没装任何内核插件（与 `pluginTools` 同一条理由）。
   */
  readonly pluginPromptFlags?: Readonly<Record<string, boolean>> | undefined;
}

export interface AgentRunOptions extends Omit<TurnRunOptions, 'session'> {
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  /**
   * 同一批插件贡献的**提示词目录**。
   *
   * 它只出现在这一层而不在 `TurnRunOptions` 上，因为**提示词目录挂在工作区上**
   * （`openWorkspaceContext` 的参数），而工作区由本层现开——持续会话那条路自己开
   * 工作区，因此它在自己那一处递（`repl-session.ts`）。
   */
  readonly pluginPromptDirs?: readonly PromptDirectory[] | undefined;
}

/**
 * 本宿主的缺省轮数预算。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TURNS` 是 20——那是**库的**保守缺省，不该动它：
 * 任何嵌入方都继承它，而库不知道自己被装在什么场景里。但一步 = 一次模型请求
 * 加上它发起的工具调用，二十步跑不完一件真活：读几个文件、拆几个工作项、
 * 派一个子代理再收回结论，二十步就到顶了，随后运行以「达到最大轮数」终止——
 * **未完成的工作停在原地，而那不表示做完了**。
 *
 * 「这次部署愿意烧多少轮」是部署决定，与沙箱模式、`fillUsage` 同一条规矩：
 * 库不替部署方选，命令行就是那个部署方。取一个大到不挡路的数，
 * 真正的刹车交给另外两处——失败预算（重复走同一条死路会先被拦下）与用户自己的
 * Ctrl+C。要更紧就 `--max-turns`。
 */
export const DEFAULT_TURN_BUDGET = 3000;

/**
 * 本宿主的缺省**失败预算**：只计「命令真跑了但失败」那一档。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TOOL_FAILURES` 是 12，那是**库的**保守缺省，
 * 不该动它——理由与轮数那一格逐字相同。但这个宿主只调了轮数没调它，后果是
 * **一次 3000 轮的运行里只允许 12 次执行失败**：相当于要求模型 99.6% 的命令一次就对。
 * 编译报错、测试没过、依赖装一半、路径试错都算在这 12 次里，一件要装依赖、试脚本、
 * 跑质检的真活轻松撞满，而它每一步都在正常地探索。
 *
 * 取 200：与轮数预算的比是 1:15，也就是"平均每十五步允许一次执行失败"——真实的
 * 探索远低于这个密度，而一条每步都失败的死循环会在 200 步内停下，只烧掉轮数预算的
 * 十五分之一。
 *
 * **调大它不等于放任打转，但也别把话说满。** 抬到 200 之后，真正会响的是两样：
 * 过线时给模型的自救提醒（`@topos/core` 的 `session/failure-guidance.ts`，过半与
 * 四分之三各一条）与轮数预算本身。
 *
 * **死路刹车这里帮不上忙**——独立评审点出过这一条：`RUN_FIXED_FAILURE_CODES` 今天
 * 只收 `read-only-mode` 一个码，而那张名单的注释明确把 `command-failed` 列为反例
 * （"一条编译失败的命令改对之后就过了，重复不等于死路"）。所以一个在可写运行里
 * 反复撞 `command-failed` 的模型，那道闸一次都不会响。
 *
 * 退出码分流（命令名写错不计费）同理：它减的是误伤，不是打转。
 */
export const DEFAULT_TOOL_FAILURE_BUDGET = 200;

/**
 * 本宿主的缺省**重试预算**：只计「跑了但没跑完」那一档，今天只有墙钟超时。
 *
 * 与上面那份分开，因为两者刹车的松紧本就不同（`@topos/core` 的 `loop/failure.ts`）：
 * 一条超时的命令第二次可能就过了，而一条编译失败的命令原样再跑必然同样失败。
 *
 * 取 24 而不是跟着 200 走：**这一档计的是墙钟**。命令工具的缺省超时是两分钟，
 * 24 次撞满即约四十八分钟白等——再宽下去，用户看到的就是一次长久无声的运行。
 */
export const DEFAULT_RETRYABLE_FAILURE_BUDGET = 24;
