/**
 * 组合根 · 子代理面的装配（P6 §5.4）。
 *
 * 把四块拼起来：**专家解析**（谁能干什么）、**驱动**（起子会话）、**账本**（谁在飞、
 * 谁能掐、重启后谁是孤儿）、**投递**（结论怎么进父代理的上下文）。四块互不认识，
 * 这里是唯一知道它们全部存在的地方。
 *
 * 两处纪律：
 *
 *  1. **不给 `subagent` 配置即整块不装。** 子代理会改变一次运行的成本结构与安全面
 *     （多一个执行世界、多一份沙箱策略），那是部署方要显式选择的东西。
 *  2. **报告在步首投递，不在完成的那一刻投递。** 完成时刻是任意的，报告可能插在
 *     一条 `assistant.message`（含 tool_use）与配对的 `tool.result` 之间，把一轮劈成
 *     两半——多数端点直接拒收。步首是那个安全点。
 */
import { resolveExpert, type ExpertSource, type ResolvedExpert } from '../expert/index.js';
import { AGENT_PRE_STEP } from '../loop/events.js';
import type { Disposer } from '../registry/index.js';
import {
  createReportInbox,
  createSubagentRegistry,
  deliverPendingReports,
  type ReportInbox,
  type SubagentLaunch,
  type SubagentRegistry,
} from '../subagent/index.js';
import { createSubagentTools } from '../tools/index.js';
import type { Tool } from '../tools/index.js';

import type { AgentConfig } from './agent.js';
import type { RunContext } from './run.js';
import { createChildSessionStarter, type ChildSessionStarterOptions } from './subagent.js';
import { createWorkStoreFor } from './tools.js';

export interface SubagentSuiteConfig {
  /** 专家配置的来源。**必填**：没有专家就没有子代理——它是"以什么身份去干"的答案。 */
  readonly experts: ExpertSource;
  /** 运行时实例标识。孤儿判定靠它，多实例部署下必须逐实例不同。 */
  readonly lifecycleId: string;
  /** 子代理标识的生成。由调用方给——组合根不该为此依赖 `node:crypto`。 */
  readonly newId: () => string;
  readonly maxDepth?: number | undefined;
  /** 子代理的模型档位映射。不给即与父代理同一个模型。 */
  readonly modelOf?: ChildSessionStarterOptions['modelOf'] | undefined;
  readonly maxTurns?: number | undefined;
}

export interface SubagentSuite {
  readonly tools: readonly Tool[];
  readonly registry: SubagentRegistry;
  readonly inbox: ReportInbox;
  /** 挂在步首的投递器。跑完一次运行要摘掉。 */
  attach(): Disposer;
}

/**
 * 专家解析的**缓存**：一次运行内同一个专家只解析一次。
 *
 * 不缓存的话，起十个同专家的子代理就读十遍配置文件。缓存的作用域是**一次运行**——
 * 挂到进程上，用户改完专家配置要重启才生效，而专家配置本来就是可热改的数据。
 */
function expertResolver(
  config: SubagentSuiteConfig,
  knownToolNames: readonly string[],
): (name: string) => Promise<ResolvedExpert> {
  const cache = new Map<string, Promise<ResolvedExpert>>();
  return (name) => {
    const hit = cache.get(name);
    if (hit !== undefined) {
      return hit;
    }
    const pending = resolveExpert({ name, source: config.experts, knownToolNames });
    cache.set(name, pending);
    return pending;
  };
}

export function createSubagentSuite(
  run: RunContext,
  base: AgentConfig,
  config: SubagentSuiteConfig,
  knownToolNames: readonly string[],
): SubagentSuite {
  const inbox = createReportInbox();
  const resolve = expertResolver(config, knownToolNames);
  const starter = createChildSessionStarter(run, base, {
    ...(config.modelOf === undefined ? {} : { modelOf: config.modelOf }),
    ...(config.maxTurns === undefined ? {} : { maxTurns: config.maxTurns }),
    ...(base.events === undefined ? {} : { events: base.events }),
  });

  /**
   * 账本要的启动函数。
   *
   * **专家解析失败要变成一次失败的执行，而不是抛给账本**：账本记的是"这个子代理
   * 怎么了"，而"专家名拼错了"正是它该记下来的一种收场——抛出去的话，
   * 工作项会停在进行中，而它从来没跑起来过。
   */
  const launch = (spec: Parameters<SubagentRegistry['start']>[0]): SubagentLaunch => {
    let abort: ((reason?: string) => void) | undefined;
    const done = (async () => {
      const expert = await resolve(spec.expert).catch((error: unknown) => {
        throw error instanceof Error ? error : new Error(String(error));
      });
      const execution = starter(spec, expert);
      abort = execution.abort;
      const outcome = await execution.done;
      // 三种收场分开写：被中断、带原因收场、正常完成。**中断与失败不能合并**——
      // 被叫停不是一次失败，混成一个会让重试策略与人的判断全建在假事实上。
      if (outcome.aborted) {
        return { ok: false as const, summary: outcome.summary, reason: outcome.reason ?? '被中断' };
      }
      if (outcome.reason !== undefined) {
        return { ok: false as const, summary: outcome.summary, reason: outcome.reason };
      }
      return { ok: true as const, summary: outcome.summary };
    })();
    return {
      done,
      abort: (reason?: string) => abort?.(reason),
    };
  };

  const registry = createSubagentRegistry({
    store: createWorkStoreFor(run),
    launch,
    lifecycleId: config.lifecycleId,
    ...(config.maxDepth === undefined ? {} : { maxDepth: config.maxDepth }),
    // 结局进收件箱，**投递方式由收件箱那一侧决定**——账本不认识"静默还是唤醒"。
    onSettled: (report) => {
      inbox.submit(report);
    },
  });

  return {
    registry,
    inbox,
    tools: createSubagentTools({
      registry,
      work: createWorkStoreFor(run),
      newId: config.newId,
    }),
    attach(): Disposer {
      const bus = run.session.workspace.process.registry.events;
      return bus.use(AGENT_PRE_STEP, async (payload, next) => {
        // 步首排空收件箱：静默入库的报告在这一刻变成父代理看得见的东西。
        // 失败不终止轮次——少看一眼报告，比把一次跑得好好的运行打死便宜得多。
        await deliverPendingReports({ log: run.session.log, inbox }).catch(() => undefined);
        void payload;
        return next();
      });
    },
  };
}
