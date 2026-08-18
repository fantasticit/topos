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
import type { ResolvedExpert } from '../expert/types.js';
import type { AgentEventSink } from '../loop/index.js';
import type { SubagentSpec } from '../subagent/types.js';
import type { Tool } from '../tools/index.js';

import { createAgent, type AgentConfig } from './agent.js';
import { assertActive } from './lifecycle.js';
import { beginRun } from './run.js';
import type { RunContext } from './run.js';
import { openSessionContext } from './session.js';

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
     * **把专家本身传下去**，不只是拿它裁一次工具。
     *
     * 两件事此前一并漏了：白名单只裁了下面那一个槽（`createAgent` 之后还会追加
     * 子代理面，绕过它），而专家声明的 `promptSections` 压根没人接——optional
     * 目录里那些节写了也白写。给了这个字段，两件事都由 `createAgent` 一处解决。
     */
    expert: { toolNames: expert.toolNames, promptSections: expert.promptSections },
    // 子代理不自己再起子代理：那条路要经账本的深度检查，而账本在上一层。
    work: undefined,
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
              reason: result.error?.message ?? `子代理以 ${result.status} 收场`,
            };
      } catch (error) {
        // 子代理炸了**不许把父代理也带走**：它的全部意义就是把风险隔离在外面。
        return {
          summary: '',
          aborted,
          reason: `子代理异常：${error instanceof Error ? error.message : String(error)}`,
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

/**
 * 从子代理自己的日志里取最后一段助手文本作为结论。
 *
 * **只取最后一段**：中间过程留在它自己的日志里，那正是防火墙要挡住的东西。
 */
async function lastAssistantText(run: RunContext): Promise<string> {
  const records = await run.session.log.records();
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const event = records[index]?.value;
    if (event?.type === 'assistant.message' && event.text !== undefined && event.text !== '') {
      return event.text;
    }
  }
  return '';
}
