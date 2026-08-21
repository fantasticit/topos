/**
 * **把 `assignee` 的两种执行体真的接上**：后台作业与团队成员。
 *
 * ## 这一块此前是空的，而且是安静地空着
 *
 * `WorkAssignee` 有四种，今天只有 `self` 真的跑（那就是 agent 自己）。`job` 与
 * `member` 的实现都写完测完导出了——`createJobManager` 两个阶段前就在了，
 * `role: 'member'` 直到这一轮才长出执行体——但**全仓零生产调用者**。后果是一条指派
 * 出去的工作项被推进到 `in_progress` 之后安静地永远停在那儿，占着同层唯一的进行中
 * 名额（`work/gates.ts` 的 `layer-busy`），后面的活全部推不动，而没有任何一处报错。
 *
 * CLAUDE.md 把这类叫「Wire 未完成不算完成」，并记着一个同形状的先例
 * （`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）。本模块就是那一步。
 *
 * ## 装配有一个环，用闭包解开
 *
 * ```
 * 注册表 → 进 AgentConfig → createAgent → agent.workStore → 收尾器
 *   ↑                                                          │
 *   └──────────── 成员执行体要 config、作业收场要收尾器 ←────────┘
 * ```
 *
 * 三者互为前提。解法是**先造壳、后回填**：`createWorkRuntime` 先交出注册表（它的
 * 两个执行体都只是闭包，跑起来才去读回填的东西），装配点拿它建完 agent 之后调
 * `ready(agent, config)` 把另外两样填进去。
 *
 * **回填之前被派到的活如实报错**，不静默排队：那种情况只可能是装配点写错了顺序，
 * 而排队会把一个装配错误变成"某些活偶尔不跑"。
 *
 * ## 收尾必须写到**最外面**那份存储
 *
 * `agent.workStore` 是包过发布层与派发层的那一份。写进最里面那份的话，一次收尾不会
 * 发出 `work.delta`——界面上那条项永远停在进行中，而它其实早就跑完了。
 */
import type {
  Agent,
  AgentConfig,
  AgentEventSink,
  BlobStore,
  ProcessRunner,
  RunContext,
} from '@topos/core';
import {
  createJobManager,
  createWorkExecutorRegistry,
  createWorkSettler,
  workStoreFor,
  type StalledWorkDispatch,
  type WorkExecutorRegistry,
  type WorkSettlementRejection,
  type WorkSettler,
} from '@topos/plugin-work';
import { MEMBER_ASSIGNEE_KIND, createMemberStarter, type MemberRegistry } from '@topos/plugin-team';

export interface WorkRuntimeInput {
  readonly run: RunContext;
  /** 作业的工作目录，取工作区根——与沙箱边界同一份事实。 */
  readonly cwd: string;
  /** 受限进程的完整环境表。**不隐式继承宿主**（`topos-sandbox` D10）。 */
  readonly env: Readonly<Record<string, string>>;
  /** 与 `Bash` 工具**同一份**壳解析结果：两边由不同的壳解释同一条命令是查不出来的坑。 */
  readonly shell: readonly string[];
  readonly lifecycleId: string;
  readonly runner: ProcessRunner;
  readonly blobs: BlobStore;
  /** 成员那三帧（起 / 状态 / 结论）的出口。中间过程一条都不走它。 */
  readonly emit: AgentEventSink;
  /**
   * 这条**会话**的在飞成员名册。中止信号由它给，不由本次运行给。
   *
   * 按会话装配而不是按运行：成员执行的是一条会话作用域的工作项，接本次运行的信号的话
   * 团长一收场它当场被杀（用户实测：「主会话会主动停止，导致派出去的成员全部被杀了」）。
   */
  readonly members: MemberRegistry;
  /**
   * 「这一项进了进行中却没人跑它」与「它跑完了但树没收尾」的唯一出口。
   *
   * **必填**：给缺省等于允许装配时忘掉它，而忘掉的后果恰恰是无声的——那正是本模块
   * 要修的那个 bug 的形状。最会被踩到的是 `open-children`：成员建了子项没了结就报
   * 自己完成，写回被拒，那一项仍然停在进行中。
   */
  readonly onProblem: (message: string) => void;
}

export interface WorkRuntime {
  readonly registry: WorkExecutorRegistry;
  /**
   * 装配完 agent 之后回填，**并把它原样交回**。
   *
   * 返回 agent 是为了让调用点只能写成 `const agent = runtime.ready(createAgent(...), config)`
   * ——"忘了回填"因此在结构上更难发生。变异检验证过忘掉的代价：派出去的活一个都不跑，
   * 而现象与本来那个 bug 一模一样。
   */
  ready(agent: Agent, config: AgentConfig): Agent;
}

function stalledMessage(stalled: StalledWorkDispatch): string {
  return stalled.kind === 'unregistered'
    ? `工作项 ${stalled.workId} 指派给了 ${stalled.assignee}，但这个部署没有登记对应的执行体——它会一直停在进行中`
    : `工作项 ${stalled.workId} 的 ${stalled.assignee} 执行体没起来：${stalled.message}`;
}

function rejectedMessage(rejection: WorkSettlementRejection): string {
  return `工作项 ${rejection.workId} 跑完了，但结局写不回树上（${rejection.code ?? '存储抛错'}）：${rejection.message}`;
}

export function createWorkRuntime(input: WorkRuntimeInput): WorkRuntime {
  /*
   * 回填之前这两个都是空的。执行体只有被**派到活**的时候才会读它们，而那必然发生在
   * 装配之后——除非装配点写错了顺序，而那时如实报错比静默排队强：排队会把一个
   * 装配错误变成"某些活偶尔不跑"。
   */
  let settler: WorkSettler | undefined;
  let config: AgentConfig | undefined;
  /**
   * 团长**实际装着的**那批工具。专家白名单拿它当裁剪源（与子代理那条路同一形状）。
   *
   * 与 `config` 一起回填：`ready(agent, config)` 手里正好有这两样，而它们必须来自
   * **同一次装配**——各取一份的话，白名单裁的是另一张表。
   */
  let inheritedTools: Agent['tools'] | undefined;

  const jobs = createJobManager({
    runner: input.runner,
    blobs: input.blobs,
    cwd: input.cwd,
    env: input.env,
    lifecycleId: input.lifecycleId,
    shell: input.shell,
    // 箭头把解析推迟到真的收场那一刻——建作业管理器时收尾器还不存在。
    onFinished: (outcome) => {
      if (settler === undefined) {
        input.onProblem(`作业 ${outcome.workId} 收场时收尾器还没装上：结局没写回树上`);
        return;
      }
      void settler.settleJob(outcome);
    },
  });

  const registry = createWorkExecutorRegistry({
    onStalled: (stalled) => {
      input.onProblem(stalledMessage(stalled));
    },
    onCancelFailed: (workId, error) => {
      input.onProblem(
        `工作项 ${workId} 被级联收尾了，但掐它的时候出了问题：${
          error instanceof Error ? error.message : String(error)
        }——账上写着取消了，进程可能还在烧`,
      );
    },
    executors: {
      job: {
        start: (item) => {
          void jobs.start(item);
        },
        /*
         * **级联收尾要真的把进程掐掉。** 只改状态就是「账上写着取消了、CPU 还在烧」。
         * 这条线此前由 `work/cancel-on-cascade.ts` 那个只认 `job` 的装饰器负责，
         * 而它全仓零生产调用者；现在由注册表统一问，三种执行者一视同仁。
         */
        cancel: (item) => {
          jobs.cancel(item.id);
        },
      },
      /*
       * **键是派发键，不是 `'member'`**（D5）。成员那一支已经改走 `ExtensionAssignee`
       * 信封，`dispatchKeyOf` 交出来的是 `topos.team.member`——写字面量的话，
       * 派出去的项会报「这个部署没有登记对应的执行体」，而那条路是静默停摆的。
       */
      [MEMBER_ASSIGNEE_KIND]: {
        start: async (item) => {
          if (config === undefined || settler === undefined || inheritedTools === undefined) {
            input.onProblem(`工作项 ${item.id} 派给成员时装配还没完成：这一项不会有人跑`);
            return;
          }
          /*
           * **`await` 的是"起"，不是"跑完"**：启动函数是异步的（起跑前要把成员的
           * 专家解析出来，工具面按它的白名单裁），而专家名拼错、配置坏掉必须变成一次
           * `start-failed` 报出去——不 await 的话那条项会停在进行中，且它从来没跑起来过。
           * 契约仍是 `executors.ts` 写的那一条：返回的 promise 只表示起没起来。
           */
          const started = await createMemberStarter(input.run, config, {
            members: input.members,
            inheritedTools,
          })(item, { emit: input.emit });
          void started.done.then((settled) => settler?.settleMember(item.id, settled));
        },
        /** 掐**这一条**，不是这条会话上所有在飞的成员——级联收尾只收那棵子树。 */
        cancel: (item, reason) => {
          input.members.cancel(item.id, reason);
        },
      },
    },
  });

  return {
    registry,
    ready(agent, agentConfig): Agent {
      config = agentConfig;
      inheritedTools = agent.tools;
      /*
       * **收尾写的必须是最外面那一份存储**（包过发布层与派发层的那个）。写进里面那份
       * 的话，一次收尾不会发出 `work.delta`——界面上那条项永远停在进行中，而它其实
       * 早就跑完了。它此前从 `agent.workStore` 来；工作项外置之后 core 不再持有它，
       * 改由 `workStoreFor(run, config)` 按运行记忆一份交出来——**同一个实例**，
       * 同一条理由。
       *
       * 没装工作项面就没有树可写——那是合法配置，但此时也不该有活被派出去。
       */
      const store = workStoreFor(input.run, agentConfig);
      if (store !== undefined) {
        settler = createWorkSettler({
          store,
          onRejected: (rejection) => {
            input.onProblem(rejectedMessage(rejection));
          },
          /*
           * **后台作业收场那张卡的出口**（`@topos/plugin-work` 的 `display.ts`）。
           *
           * 取的是这次装配那一份 `events`，与整条帧流同一个出口——另记一份的话，
           * "这次运行的事件发到哪"就有了两个答案。不给的结果是明确的降级：结局照写，
           * 只是用户仍然只看得到任务行翻个状态，退出码与输出一个字都没有。
           */
          ...(agentConfig.events === undefined ? {} : { emit: agentConfig.events }),
        });
      }
      return agent;
    },
  };
}
