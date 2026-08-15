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
}

/** 子代理会话标识：从子代理标识派生，**可预测**——排障时按标识就能找到它的日志。 */
export function childSessionIdOf(parentSessionId: string, subagentId: string): string {
  return `${parentSessionId}--sub-${subagentId}`;
}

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
    // **模式取专家的，不跟着父代理走。** 否则一个只读专家在全权限的父运行里
    // 会变成全权限，而没有任何东西会报错。
    deploymentMode: expert.mode,
    // 白名单而不是黑名单：新增一个工具时，黑名单制的专家会悄悄获得它。
    tools: base.tools?.filter((tool) => expert.toolNames.includes(tool.name)),
    modelName: options.modelOf?.(expert) ?? base.modelName,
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
    const run = beginRun(session, { runId: `${parent.runId}-sub-${spec.id}` });

    const config = childAgentConfig(base, expert, options);

    const agent = createAgent(run, config);
    let aborted = false;
    let abortReason: string | undefined;

    const done = (async (): Promise<SubagentOutcome> => {
      try {
        const result = await agent.start({ input: [{ type: 'user.message', text: spec.task }] });
        const summary = await lastAssistantText(run);
        if (aborted) {
          return {
            summary,
            aborted: true,
            ...(abortReason === undefined ? {} : { reason: abortReason }),
          };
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
