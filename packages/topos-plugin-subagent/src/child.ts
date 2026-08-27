/**
 * 组合根 · 子代理的**驱动**（`SubagentSeam.start` 背后的默认实现）。
 *
 * 它做的事只有一件：**把一个子代理规格变成一次真的在跑的运行**。谁在飞、深度多少、
 * 谁能掐、掐完什么终态——那些是账本（`subagent/registry.ts`）的事，不在这里。
 * 两者的边界就是本文件返回的那个启动函数：账本注入它、调用它、不认识它背后是什么。
 *
 * 这条边界的回报是 spec 那句「背后可以是全新子会话，也可以是向别处委托的一轮对话」——
 * 换一个启动函数就换掉了整个执行世界，账本一行不用改。
 *
 * 三条纪律：
 *
 *  1. **子代理有自己的会话日志。** 这是"上下文防火墙"这个说法的物理形态：它的中间
 *     过程落在自己的日志里，父代理的历史里只留一份结论。共用一条日志的话，
 *     防火墙就只剩一句口号。
 *  2. **默认只读。** 文件效果模式来自专家配置，而专家的缺省是 `read-only`；
 *     要写入必须在配置里显式声明，且实例化时仍要走审批（design §10 / spec）。
 *  3. **工具面按专家的白名单裁。** 白名单而不是黑名单：新增一个工具时，
 *     黑名单制的专家会悄悄获得它，而没有任何地方会报错。
 */
import {
  assertActive,
  beginRun,
  createAgent,
  openSessionContext,
  type AgentConfig,
  type AgentDefinition,
  type AgentEventSink,
  type ExpertName,
  type ResolvedExpert,
  type RunContext,
  type Tool,
} from '@topos/core';

import { lastAssistantText } from '@topos/core/extension';
import { WORK_CONFIG_KEY } from '@topos/plugin-work';

import type { SubagentSpec } from './types.js';

/** 去掉工作项那一个键，其余原样。**不改原对象**——配置是共享的。 */
function withoutWork(
  extensions: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(extensions).filter(([key]) => key !== WORK_CONFIG_KEY));
}

/**
 * 一次在飞的子代理执行。
 *
 * `done` 只承诺**收场**，不承诺成功——失败与被中止都从这里回来，账本据此记终态。
 * `abort` 必须真的把执行停掉（与 P5 作业的「杀得掉」同一条判据）。
 */
export interface SubagentExecution {
  readonly done: Promise<SubagentOutcome>;
  abort(reason?: string): void;
}

export interface SubagentOutcome {
  /** 结论正文。子代理最后说的那段话——**不是它的全过程**。 */
  readonly summary: string;
  /** 非正常收尾的原因；正常收尾时没有这个字段。 */
  readonly reason?: string | undefined;
  readonly aborted: boolean;
}

export type SubagentStarter = (spec: SubagentSpec, expert: ResolvedExpert) => SubagentExecution;

export interface ChildSessionStarterOptions {
  /** 子代理运行的模型名。缺省与父代理同一个——档位到模型名的映射由部署方持有。 */
  readonly modelOf?: ((expert: ResolvedExpert) => string) | undefined;
  /** 宿主可见事件的出口。子代理的事件也要发得出去，否则界面上它就是个黑盒。 */
  readonly events?: AgentEventSink | undefined;
  /** 每个子代理的轮数预算。**默认比父代理紧**：跑飞的子代理最贵。 */
  readonly maxTurns?: number | undefined;
  /**
   * 父代理**实际装着的**那批工具，用来给专家白名单当裁剪源。
   *
   * 必须由调用方交出来：`base.tools` 只在"宿主自己替换了整张工具表"时才有值，
   * 而两个宿主都不传（它们用缺省工具面）。于是此前那句
   * `base.tools?.filter(...)` 里的 `?.` 直接短路——**白名单一条都没裁**。
   * 实测：只读的 `researcher` 拿到了全套 17 个工具，含 `subagent_start` 与 `Write`。
   */
  readonly inheritedTools?: readonly Tool[] | undefined;
  /**
   * **专家自己的那份正文**，按专家名索引（来自专家包的 `agents/<name>.md`）。
   *
   * 不给即行为一个字不变：`<ws>/experts/*.json` 手写的那些专家本来就没有正文，
   * 它们仍然用宿主的人格。**这一栏不许有缺省**——"取不到就随手挑一份"的形态，
   * 现象是某个专家忽然换了个人格而没有任何一处报错。
   *
   * 为什么不从 `ExpertSource` 顺出来：那一侧的契约是吐一份 `ExpertConfig` 文本，
   * 而正文不在 `ExpertConfig` 上、也不该在（core 的 `expert/types.ts`：配置是数据
   * 不是代码）。于是正文走这条并行的道，由组合根从专家包那边取
   * （`expertDefinitionsOf`）。
   */
  readonly definitions?: ReadonlyMap<ExpertName, AgentDefinition> | undefined;
  /**
   * **子代理即使只读也写得进去的那几个落点**（交付目录与草稿目录），绝对路径。
   *
   * 与团队成员那一侧同一条裁决（`@topos/plugin-team` 的
   * `MemberStarterOptions.extraWritableRoots` 上写着整段理由）：专家缺省 `read-only` 是对的、
   * 不该动；但「只读」的本意是**不许改别人的东西**，不是**不许产出**。一个交不出产出的
   * 子代理，长报告只有一条路能回来——塞进模型的输出，而那受单次输出上限管，长产出必然
   * 在半路断掉。
   *
   * 走 `extraWritableRoots`：`writableRootsFor` 明写「两种模式都再加上策略**显式列名**的
   * 额外可写根」，`read-only` 也不例外。
   *
   * **由组合根给**：绝对路径要工作区根才算得出来，而目录名是产物那一块的部署约定——
   * 两样都不是本包认识的东西。**不给就一个根都不开。**
   *
   * **这一份比"交付落点"宽，那笔账记在成员那一侧**（`MemberStarterOptions`
   * `.extraWritableRoots` 的「三个口子」小节，逐条对子代理同样成立）：组合根交下来的
   * 里面还有整个 `$HOME`（非 Windows，见 `@topos/core/deploy` 的
   * `ensureDerivedWritableRoots`），而可写根不分模式——一个只读的子代理，它的 `Bash`
   * 同样够得着主目录。那不是这次引入的（从前顺着 `...base` 拿到的是父代理那一份），
   * 但也没有被这次堵掉。
   */
  readonly extraWritableRoots?: readonly string[] | undefined;
}

/**
 * 子代理会话标识的分隔记号。**格式只在本文件定义一次**：宿主要能反过来认出
 * 「这是一条子代理会话」，抄一份字面量过去，改格式那天两端会悄悄不认。
 */
const CHILD_SESSION_MARK = '--sub-';

/** 子代理会话标识：从子代理标识派生，**可预测**——排障时按标识就能找到它的日志。 */
export function childSessionIdOf(parentSessionId: string, subagentId: string): string {
  return `${parentSessionId}${CHILD_SESSION_MARK}${subagentId}`;
}

/**
 * 这条会话**是不是某个子代理的**。
 *
 * 子代理的日志与用户的对话住在同一个 `<ws>/sessions/` 目录里（那是刻意的：
 * 排障时按标识就能找到它）。代价是任何一处「把这个目录列出来」的地方都分不清
 * 两者——实测的形态是桌面端刷新之后，用户的任务列表里多出几条裸 UUID，
 * 他从来没开过那些对话；而且子代理标识以父标识开头，界面一截断，看着像一条重复。
 *
 * 判的是**格式**（两侧都得有东西），不是"含不含某个词"：一条叫 `sub-1` 或
 * `my-subway-notes` 的普通会话不该被牵连。
 */
export function isChildSessionId(sessionId: string): boolean {
  const at = sessionId.indexOf(CHILD_SESSION_MARK);
  return at > 0 && at + CHILD_SESSION_MARK.length < sessionId.length;
}

/*
 * **这里曾经有 `parentSessionIdOf`。**
 *
 * 转出它的理由写的是"让『这条日志属于哪次对话』有一个唯一答案"，但全仓一个
 * 消费者都没有（`isChildSessionId` 有两个）。一个没有第二方的"唯一答案"只是
 * 一段会漂移的死代码——真需要时再加，那时它会带着调用者一起进来。
 */

/**
 * 子代理的 agent 配置：**由专家决定的那几件事逐条覆盖基础配置**。
 *
 * 抽成纯函数是为了它能被真的断言到——留在闭包里，"只读专家在可写的父运行里
 * 仍然只读"这条性质就只能靠"我传了什么"来间接推断，而那种断言永远不会红。
 */
export function childAgentConfig(
  base: AgentConfig,
  expert: ResolvedExpert,
  options: ChildSessionStarterOptions = {},
): AgentConfig {
  /*
   * **按名字取，取不到就没有**（不落回任何一份"手边的"定义）。
   *
   * 这一行是「专家包的正文真的到得了模型」那条链上的最后一步：core 那边
   * `overridesOf` 会把它转成一份 `persona` 覆盖，覆盖节把原来那一节**剔出装配面**
   * 而不是追加。在它之前，`agent-file.ts` / `personaOverrideOf` /
   * `AgentConfig.expert.definition` 三样全是零产线调用者。
   */
  const definition = options.definitions?.get(expert.name);
  return {
    ...base,
    /*
     * **事件出口默认掐掉，不跟着父代理走。**
     *
     * `...base` 把父代理的 `events` 一并带了过来——于是子代理的每一条
     * `message.delta` / `tool.*` 都以父会话的身份发出去，而协议次版本 9 的裁决
     * 恰恰禁止这件事（「中间过程一条都不上线……并发两个子代理时「同一通道至多
     * 一个未结束文本段」这条约定当场破掉」）。实测后果就是那条预言：界面把父子
     * 两股思考逐字拼进同一行。
     *
     * 只在**调用方显式给**的时候才装（下面那一行）：那时它是一个有意的决定，
     * 而不是一次展开的副作用。
     */
    events: undefined,
    // **模式取专家的，不跟着父代理走。** 否则一个只读专家在全权限的父运行里
    // 会变成全权限，而没有任何东西会报错。
    deploymentMode: expert.mode,
    /*
     * **另外两档也得清掉，否则上面那一行是句空话。**
     *
     * `resolveSandboxPolicy` 的优先级是 **`approvedMode` > `sessionMode` >
     * `deploymentMode`**，而 `...base` 把前两档原样带了过来。只覆盖最低那一档的
     * 后果是实测过的：宿主每次运行都同时写 `deploymentMode` 与 `approvedMode`
     * （`topos-host` 的 `run-driver.ts`，两行都是用户选的那个模式），于是用户选了
     * `danger-full-access` 之后，一个声明为 `read-only` 的专家解析出来的
     * `policy.mode` 是 `danger-full-access`——`isUnrestricted` 为真，**沙箱接缝
     * 根本不被调用**，而仓里自带的四个只读专家工具表里都有 `Bash`。
     *
     * 两档的理由各不相同，但结论同一个：
     *
     *  - `approvedMode` 是**父运行那一次**的显式批准。用户批的是"这次对话可以全权限"，
     *    不是"它派出去的每个专家都可以"。要给子代理提权，那是**另一次**审批
     *    （`resolveExpertSandboxPolicy` 的 `approvedMode` 才是那条通道）。
     *  - `sessionMode` 是环境。`expert/resolve.ts` 已经就这一条裁过：把会话模式接进来，
     *    「一个只读的调研专家在一个可写会话里会自动变成可写的」。那条裁决管的是
     *    专家策略的直接解析路径，这里是同一件事的驱动路径，两边必须同一个答案。
     *
     * 为什么不是"只清 `approvedMode`"：`sessionMode` 眼下没有生产者，但它是个
     * 公开字段、优先级也在 `deploymentMode` 之上——留着它，同一个漏在宿主哪天
     * 开始记会话模式的那一刻原样复活，且没有任何东西会报错。
     */
    approvedMode: undefined,
    sessionMode: undefined,
    /*
     * 白名单而不是黑名单：新增一个工具时，黑名单制的专家会悄悄获得它。
     *
     * **优先用 `inheritedTools`**：那是装配层交来的、父代理**实际装着**的那批
     * 工具（`createAgent` 总是传，且严格更全——含 ask/work/memory/team）。
     * 曾经这里是 `base.tools ?? inheritedTools`，顺序反了：宿主换过整张表时裁的是
     * 原始那份、否则裁的是完整那份，同一个专家的白名单在两种部署下得到不同的
     * 工具集。`base.tools` 留作回落，那是**独立使用 starter**（不经 `createAgent`）
     * 时唯一的来源。
     *
     * 都没有就给**空表**而不是 `undefined`——`undefined` 在下游等于"用缺省全套"，
     * 那正是这个缺口原来的形状（实测只读的 researcher 拿到全套 17 个工具）。
     */
    tools: (options.inheritedTools ?? base.tools ?? []).filter((tool) =>
      expert.toolNames.includes(tool.name),
    ),
    modelName: options.modelOf?.(expert) ?? base.modelName,
    /*
     * **把白名单本身传下去**，不只是拿它裁一次工具：白名单只裁了下面那一个槽
     * （`createAgent` 之后还会追加子代理面，绕过它），给了这个字段才由
     * `createAgent` 在出口上再裁一次。
     */
    expert: {
      toolNames: expert.toolNames,
      ...(definition === undefined ? {} : { definition }),
    },
    /*
     * **工作项面掐掉**：子代理不自己再起子代理（那条路要经账本的深度检查，而账本在
     * 上一层），而账本写的是工作项。
     *
     * 掐法是从 `extensions` 口袋里**删掉工作项那个键**，不是给一个 `undefined` 字段
     * ——那个字段随工作项外置一起没了。删键这件事本包做得起：它本来就依赖
     * `@topos/plugin-work`（工作项是它的地基），因此 `WORK_CONFIG_KEY` 就在手边，
     * 不构成一次跨插件询问。
     */
    ...(base.extensions === undefined ? {} : { extensions: withoutWork(base.extensions) }),
    /*
     * **运行时可写根一律清掉。**
     *
     * 它的来源是宿主给主 agent 开的那个口子（`run-driver.ts` 的桌面主题目录），
     * 与子代理无关；而 `guardRuntimeWritePath` 的签名里**没有 policy**，全程不看模式
     * ——于是 `...base` 原样带下去的结果是：一个声明为 `read-only` 的专家，
     * 它的 `runtimeWritableRoots` 与父代理一字不差。正确形状是**只属于"用户直接在
     * 对话的那个 agent"，派生出去的运行一律不继承**（成员那边是同一个洞，一并堵了）。
     */
    runtimeWritableRoots: undefined,
    /*
     * **额外可写根整个换掉，不继承父代理那一份。**
     *
     * 与上面那条同源：`...base` 会把父代理的那一份原样带下来，而它是为**用户直接在对话
     * 的那个 agent** 开的。子代理拿到的只能是这次显式交给它的那些——交付与草稿两个落点
     * （见 `extraWritableRoots`）。
     */
    extraWritableRoots: options.extraWritableRoots,
    /*
     * **在飞成员名册不必在这里清。**
     *
     * 它此前是 `members: undefined` 一行：团长那份名册顺着 `...base` 传下来，子代理
     * 自己那次运行也会「等成员都回来再收场」，而它一个成员都没派。
     *
     * `@topos/plugin-team` 外置时把名册换成了一个**按会话取**的池子，而子代理跑在
     * 自己的会话上（`childSessionIdOf`），取到的必然是一份空名册——空名册的
     * `waitFor()` 与 `claimSettled()` 都立刻返回，行为与"没装"逐字相同。
     * 于是这条禁令从"记得清掉"变成**结构上不可能发生**，也就不再需要本包认识团队。
     */
    ...(options.maxTurns === undefined ? {} : { maxTurns: options.maxTurns }),
    ...(options.events === undefined ? {} : { events: options.events }),
  };
}

/**
 * 造一个「起子会话」的启动函数。
 *
 * **不在这里落任何账**：返回的对象只描述这一次执行。账本要记什么、记在哪，
 * 由注入它的那一方决定。
 */
export function createChildSessionStarter(
  parent: RunContext,
  base: AgentConfig,
  options: ChildSessionStarterOptions = {},
): SubagentStarter {
  return (spec, expert) => {
    assertActive(parent, `为子代理 ${spec.id} 起子会话`);
    const session = openSessionContext(parent.session.workspace, {
      sessionId: childSessionIdOf(parent.session.sessionId, spec.id),
    });
    /*
     * **把父运行的中止信号接下去。** `beginRun` 本来就做单向转发，此前只是没给它。
     *
     * 不给的后果：父运行被中止（用户按停、连接断了、宿主收场）时，在飞的子代理
     * 有自己的 `AbortController` 却没有任何东西连过去——它会一路跑完。
     * `DEFAULT_MAX_TURNS` 抬到 1000 之后，一个跑飞的子代理的账单是原来的五十倍。
     */
    const run = beginRun(session, {
      runId: `${parent.runId}-sub-${spec.id}`,
      signal: parent.signal,
    });

    const config = childAgentConfig(base, expert, options);

    const agent = createAgent(run, config);
    let aborted = false;
    let abortReason: string | undefined;

    const done = (async (): Promise<SubagentOutcome> => {
      try {
        const result = await agent.start({ input: [{ type: 'user.message', text: spec.task }] });
        const summary = await lastAssistantText(run);
        if (aborted) {
          /*
           * **被中断也必须给得出原因。**
           *
           * `abort()` 的 `reason` 是可选的，不给时这里原来什么都不写——于是
           * 消费者拿到一个 `aborted: true` 却 `reason` 为空的结局，
           * 而"这次为什么停了"是它唯一要问的问题。账本那一侧靠
           * `outcome.reason ?? '被中断'` 把这个洞盖住了，但 `SubagentOutcome`
           * 是转出的类型，它的其它消费者看到的就是一片空白。
           */
          return { summary, aborted: true, reason: abortReason ?? '被中断' };
        }
        return result.status === 'ok'
          ? { summary, aborted: false }
          : {
              summary,
              aborted: false,
              /*
               * **终态说成中文，原始枚举进括号。** 这句话现在同时进模型的上下文与
               * 屏幕（`transcript-subagent.ts` 把失败原因摆上卡片），两边要的东西
               * 不一样：模型靠 `result.status` 分辨轮数用尽与输出截断，用户靠前半
               * 句知道发生了什么。丢掉任一半都有人读不懂。
               */
              reason: result.error?.message ?? `专家未能完成这次任务（运行终态：${result.status}）`,
            };
      } catch (error) {
        // 子代理炸了**不许把父代理也带走**：它的全部意义就是把风险隔离在外面。
        return {
          summary: '',
          aborted,
          /*
           * **这句话会印在卡片正文上**（`transcript-subagent.ts` 把失败原因接上了
           * 投影层），因此按面向用户的措辞写：不许口语。原文是
           * 「这次派活没有产出，可重新派一次」——「派活 / 干活」正是
           * `rules/user-facing-copy.md` 术语表里点名的那个反例。
           */
          reason:
            `专家执行时出错：${error instanceof Error ? error.message : String(error)}。` +
            '本次执行没有产出结果，可重新发起该任务。',
        };
      } finally {
        run.dispose();
        session.dispose();
      }
    })();

    return {
      done,
      abort(reason?: string): void {
        aborted = true;
        abortReason = reason;
        // 真的停：中止信号一路传到模型调用与子进程（P5 给端口加的那条中止通道）。
        run.dispose();
      },
    };
  };
}
