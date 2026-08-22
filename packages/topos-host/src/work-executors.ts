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
import {
  MEMBER_ASSIGNEE_KIND,
  createMemberStarter,
  teamConfigOf,
  type MemberRegistry,
} from '@topos/plugin-team';
import { SUBAGENT_ASSIGNEE_KIND } from '@topos/plugin-subagent';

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

/**
 * 派发键 → 给用户看的名字。
 *
 * **与界面那一侧的 `ASSIGNEE_LABELS` 是同一张表**（`topos-app/src/process-names.ts`），
 * 抄一份而不是 import：宿主不许引界面包（`test/package/layer-boundaries.test.ts`），
 * 而这张表是纯字符串。不抄的代价是同一件事在转录卡片上写「团队成员」、在这条报警里
 * 写 `topos.team.member`——用户在两处读到两个词，其中一个还是内部标识。
 *
 * **两支键都要有**：`SUBAGENT_ASSIGNEE_KIND` / `MEMBER_ASSIGNEE_KIND` 是 D5 之后的
 * 信封形态，裸的 `subagent` / `member` 是改造之前落盘的项重放时报出来的旧值。
 *
 * **认不出的原样透传**（`?? assignee`）：`assignee` 在协议里是不透明字符串，硬编一句
 * 「未知执行者」会让用户连一个拿去搜的词都没有。
 */
const ASSIGNEE_LABELS: Readonly<Record<string, string>> = {
  job: '后台作业',
  [SUBAGENT_ASSIGNEE_KIND]: '子代理',
  [MEMBER_ASSIGNEE_KIND]: '团队成员',
  subagent: '子代理',
  member: '团队成员',
  user: '待处理',
};

/**
 * 一条工作项停摆时对用户说的那句话。**导出是为了让它单独可测**——它是这条路上用户
 * 能读到的全部，而走整条链才能触发一次停摆。
 *
 * 三段齐（`rules/user-facing-copy.md`）：发生了什么、为什么、下一步。前一版有两处
 * 违规，各自都会让读到它的人卡住：`assignee` 原样念出内部标识；「联系部署方」是一个
 * 本仓一处都说不出渠道在哪的动作（与规则里点名的「联系技术支持」同形）。真正做得到
 * 的下一步只有一个——去「任务列表」里把那一项收掉。
 */
export function stalledMessage(stalled: StalledWorkDispatch): string {
  const who = ASSIGNEE_LABELS[stalled.assignee] ?? stalled.assignee;
  return stalled.kind === 'unregistered'
    ? `工作项 ${stalled.workId} 需要由${who}执行，但当前版本未提供这种执行方式，` +
        '该项将一直停留在「进行中」。请在「任务列表」中手动关闭该项。'
    : `工作项 ${stalled.workId} 的${who}未能启动：${stalled.message}。` +
        '该项不会被执行，请在「任务列表」中确认后重试。';
}

function rejectedMessage(rejection: WorkSettlementRejection): string {
  return (
    `工作项 ${rejection.workId} 已执行完毕，但结果未能写回任务清单` +
    `（${rejection.code ?? '存储写入失败'}）：${rejection.message}。` +
    '清单上的状态因此不准确，请重新打开该会话以刷新。'
  );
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
        input.onProblem(
          `后台作业 ${outcome.workId} 结束时，任务清单的收尾组件尚未就绪，结果未写回清单。`,
        );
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
        `工作项 ${workId} 已被级联取消，但终止它时出错：${
          error instanceof Error ? error.message : String(error)
        }。清单上已记为取消，其进程可能仍在运行并继续消耗资源。`,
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
            input.onProblem(
              `工作项 ${item.id} 指派给团队成员时，本轮装配尚未完成，该项不会被执行。`,
            );
            return;
          }
          /*
           * **`await` 的是"起"，不是"跑完"**：启动函数是异步的（起跑前要把成员的
           * 专家解析出来，工具面按它的白名单裁），而专家名拼错、配置坏掉必须变成一次
           * `start-failed` 报出去——不 await 的话那条项会停在进行中，且它从来没跑起来过。
           * 契约仍是 `executors.ts` 写的那一条：返回的 promise 只表示起没起来。
           */
          /*
           * **专家来源从团队配置上取，不是 `workspace.experts`。**
           *
           * 那一层只有 `<ws>/experts/` 盖过用户级、盖过 core 自带的八份，**不含插件
           * 与专家包贡献的**。随仓预制的专家团搬进专家包之后这个洞当场现形：建项通过、
           * 编排权放行，推进到进行中却只得到「没有名为 requirement-analyst 的专家」，
           * 那条项从此停在进行中。理由整段写在 `TeamRuntimeConfig.experts` 上。
           */
          const experts = teamConfigOf(config)?.experts;
          if (experts === undefined) {
            /*
             * **给部署方的那句话留在这里，不进用户那条消息**（`rules/user-facing-copy.md`）：
             * 装配点要在 `TEAM_CONFIG_KEY` 上带一份 `experts`（叠好插件与专家包那一层的
             * 那份）。把它抛到屏幕上，用户读到的是一个他既看不懂、也动不了的键名。
             */
            input.onProblem(
              `工作项 ${item.id} 指派给团队成员时，本轮未提供可用的专家来源，该项不会被执行。` +
                '请确认该团队的每一位成员都有对应的专家定义。',
            );
            return;
          }
          const started = await createMemberStarter(input.run, config, {
            members: input.members,
            inheritedTools,
            experts,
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
