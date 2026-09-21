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
  type WorkDispatchOutcome,
  type WorkExecutor,
  type WorkExecutorRegistry,
  type WorkItem,
  type WorkSettlementRejection,
  type WorkSettler,
  type WorkStore,
} from '@topos/plugin-work';
import { memberStatusEvent } from '@topos/core/protocol';
import {
  MEMBER_ASSIGNEE_KIND,
  createMemberStarter,
  memberParamsOf,
  teamConfigOf,
  type MemberRegistry,
  type MemberStarterOptions,
} from '@topos/plugin-team';
import { SUBAGENT_ASSIGNEE_KIND } from '@topos/plugin-subagent';

import { rollbackStalled, settleGuard, type StalledRollback } from './work-ownership.js';

export interface WorkRuntimeInput {
  readonly run: RunContext;
  /** 作业的工作目录，取工作区根——与沙箱边界同一份事实。 */
  readonly cwd: string;
  /** 受限进程的完整环境表。**不隐式继承宿主**（`topos-sandbox` D10）。 */
  readonly env: Readonly<Record<string, string>>;
  /** 与 `Bash` 工具**同一份**壳解析结果：两边由不同的壳解释同一条命令是查不出来的坑。 */
  readonly shell: readonly string[];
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
  readonly memberDelegate?: MemberStarterOptions['delegate'];
  readonly memberInstructions?: MemberStarterOptions['instructions'];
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
 * 一条起不来的项**善后成了什么**，翻成给用户的下一步。**导出是为了单独可测**。
 *
 * 四种处境各说各的话，一句都不许合并：它们对用户的下一步完全不同——一条已经让开名额
 * 的项要的是"重新指派"，一条还有人在跑的项要的是"别动它"，一条改都没改成的项要的是
 * "去手动关掉"。合成一句"出问题了"，读到的人做不了任何事。
 */
export function rollbackNote(rollback: StalledRollback): string {
  if (rollback.kind === 'rolled-back') {
    return '该项已记为失败并让出「进行中」的名额，请在「任务列表」中确认后重新指派或重试。';
  }
  if (rollback.kind === 'failed') {
    return `该项仍停留在「进行中」（${rollback.message}），` + '请在「任务列表」中手动关闭该项。';
  }
  return rollback.why === 'running'
    ? '该项此刻另有正在执行的负责人，状态保持不变；请在「任务列表」中确认它的进度。'
    : '该项在此期间已被改动，状态保持不变；请在「任务列表」中确认它的当前状态。';
}

/**
 * 一条工作项停摆时对用户说的那句话。**导出是为了让它单独可测**——它是这条路上用户
 * 能读到的全部，而走整条链才能触发一次停摆。
 *
 * 三段齐（`rules/user-facing-copy.md`）：发生了什么、为什么、下一步。前一版有两处
 * 违规，各自都会让读到它的人卡住：`assignee` 原样念出内部标识；「联系部署方」是一个
 * 本仓一处都说不出渠道在哪的动作（与规则里点名的「联系技术支持」同形）。真正做得到
 * 的下一步只有一个——去「任务列表」里把那一项收掉。
 *
 * **善后结果是必填的第二个参数，没有缺省**：给了缺省就等于允许"接线时忘了把善后接上"，
 * 而那句话会照旧告诉用户"它将一直停留在进行中"——一句在善后接上之后就变成假的话，
 * 且没有任何一处会报错。
 */
export function stalledMessage(stalled: StalledWorkDispatch, rollback: StalledRollback): string {
  const who = ASSIGNEE_LABELS[stalled.assignee] ?? stalled.assignee;
  const said =
    stalled.kind === 'unregistered'
      ? `工作项 ${stalled.workId} 需要由${who}执行，但当前版本未提供这种执行方式。`
      : `工作项 ${stalled.workId} 的${who}未能启动：${stalled.message}。`;
  return `${said}${rollbackNote(rollback)}`;
}

/**
 * 一条已经跑完、却发现这一项**早就不归它**的成员结局。
 *
 * 不说"越权"也不说内部标识：对用户来说这不是一次错误，而是"你把这条活改派了，
 * 上一位的结果因此不算数"。下一步是唯一真做得到的那个——去看这一项现在归谁、到哪一步。
 */
export function reassignedMessage(workId: string, member: string): string {
  return (
    `成员「${member}」已完成它手上的工作，但工作项 ${workId} 在此期间已改由他人负责，` +
    '这份结果没有写回任务清单，以免覆盖当前负责人的进度。' +
    '请在「任务列表」中确认该项的当前负责人与进度。'
  );
}

function rejectedMessage(rejection: WorkSettlementRejection): string {
  return (
    `工作项 ${rejection.workId} 已执行完毕，但结果未能写回任务清单` +
    `（${rejection.code ?? '存储写入失败'}）：${rejection.message}。` +
    '清单上的状态因此不准确，请重新打开该会话以刷新。'
  );
}

/**
 * 装配完成之后**回填**进来的那几样。
 *
 * 装成一个对象而不是四个闭包变量，是行数逼出来的（成员执行体要单独成篇才压得住
 * `max-lines-per-function`），但它本来就该是一个：这四样必须来自**同一次装配**，
 * 各自散着的话，"回填了三样忘了第四样"是一个没有任何现象的错误。
 *
 * 回填之前全是空的。执行体只有被**派到活**的时候才会读它们，而那必然发生在装配之后
 * ——除非装配点写错了顺序，而那时如实报错比静默排队强：排队会把一个装配错误变成
 * "某些活偶尔不跑"。
 */
interface WorkRuntimeBackfill {
  settler: WorkSettler | undefined;
  config: AgentConfig | undefined;
  /**
   * **最外面那一份存储**（与收尾器同一个实例，见 `ready`）。
   *
   * 单独留一个引用而不是从收尾器里掏：两道闸（归属、善后）要的是"读一眼树"和
   * "写一次状态"，而收尾器的接口按设计只答"把这份结局写回去"——从它里面掏出存储
   * 等于把它那条窄接口捅穿。
   */
  store: WorkStore | undefined;
  /**
   * 团长**实际装着的**那批工具。专家白名单拿它当裁剪源（与子代理那条路同一形状）。
   *
   * 与 `config` 一起回填：`ready(agent, config)` 手里正好有这两样，而它们必须来自
   * **同一次装配**——各取一份的话，白名单裁的是另一张表。
   */
  inheritedTools: Agent['tools'] | undefined;
}

/**
 * 一条**进了进行中却没人跑**的项该怎么善后。**造在 `createWorkRuntime` 里**（它握着
 * 回填状态与报警出口），成员执行体那条早退路径也要用同一个——两处各写一遍的话，
 * 「起不来的项收不收尾」在同一个部署里会有两个答案。
 */
type StalledRecovery = (
  item: WorkItem | undefined,
  reason: string,
  said: (rollback: StalledRollback) => string,
) => void;

/**
 * 造一份「一条起不来的项怎么善后」。
 *
 * **`void` 起回滚，不 await**：这条路多半由 `onStalled` 触发，而那一下发生在
 * `dispatchingWorkStore.apply` 内部——存储写入是排队串行的，在外层还没交差时同步等
 * 一次嵌套写入就是自己等自己（整段理由在 `work-ownership.ts` 的 `rollbackStalled`）。
 *
 * 报警排在善后**之后**：这两件事对用户是同一句话的两半（"它没跑起来" +
 * "所以它现在是什么状态"），分两条发出去的话，先到的那条会告诉用户一个下一刻就
 * 被推翻的状态。
 */
function stalledRecoveryOf(input: WorkRuntimeInput, state: WorkRuntimeBackfill): StalledRecovery {
  return (item, reason, said) => {
    const store = state.store;
    if (store === undefined || item === undefined) {
      /*
       * 回填之前就被派到活（连树都还没有），或者认不出是哪一项。两者都只能如实说
       * 它停在进行中——**不许假装善后过**：那句话会让用户以为不用管它了。
       */
      input.onProblem(said({ kind: 'failed', message: '本轮的任务清单尚未就绪' }));
      return;
    }
    void rollbackStalled({
      store,
      dispatched: item,
      inFlight: () => input.members.inFlight().map((one) => one.workId),
      reason,
    }).then((rollback) => {
      input.onProblem(said(rollback));
    });
  };
}

/**
 * 团队成员那一支执行体。
 *
 * **键是派发键，不是 `'member'`**（D5）。成员那一支已经改走 `ExtensionAssignee` 信封，
 * `dispatchKeyOf` 交出来的是 `topos.team.member`——写字面量的话，派出去的项会报
 * 「这个部署没有登记对应的执行体」，而那条路是静默停摆的。
 */
/**
 * 一位成员**没起来**这件事，发一帧出去。
 *
 * ## 为什么起不来也要发帧
 *
 * 实测事故：两条成员工作项建出来即 `failed`，成因（"专家声明了未注册的工具"）只落在
 * `terminalReason` 上——而那是个只写字段（`plugin-work` 的 `display.ts` 写着这条）。
 * 于是这条路上**一条 `member.*` 帧都没有**：界面上连一张卡都不存在，用户看到的是活
 * 凭空消失，团长手里只有一句 `[失败]`，于是它判成"团队执行通道用不了"、改成自己干。
 *
 * ## 为什么是 `member.status` 而不是补一条 `member.started`
 *
 * 「先解析成员，再发 `member.started`」那条裁决不动（`plugin-team` 的 `member.ts`）：
 * 名字对不上时它从来没跑起来过，先起后败会在界面上闪出一个根本不存在的成员。
 * 而转录那一侧按 `(成员, 工作项)` 归一、且刻意容忍乱序到达
 * （`transcript-member.ts`：「续传的消费者可能先看到状态、后看到开始」），
 * 单独一帧状态就画得出一张带成因的失败卡。
 *
 * ## 认不出成员名就不发
 *
 * 那一帧的归一键就是成员名，凑一个空串会把所有起不来的成员画成同一张卡。
 * 那时用户能读到的仍是 `onProblem` 那条停摆通知。
 */
function reportMemberStartFailure(input: WorkRuntimeInput, item: WorkItem, reason: string): void {
  const member = memberParamsOf(item.assignee);
  if (member === undefined || member === '') {
    return;
  }
  input.emit(memberStatusEvent({ member, workItemId: item.id, status: 'failed', reason }));
}

function memberExecutor(
  input: WorkRuntimeInput,
  state: WorkRuntimeBackfill,
  recoverStalled: StalledRecovery,
): WorkExecutor {
  return {
    start: async (item) => {
      const { config, inheritedTools } = state;
      if (config === undefined || state.settler === undefined || inheritedTools === undefined) {
        input.onProblem(`工作项 ${item.id} 指派给团队成员时，本轮装配尚未完成，该项不会被执行。`);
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
        reportMemberStartFailure(input, item, '本轮未提供可用的 Agent 来源，该项从未开始执行');
        /*
         * **给部署方的那句话留在这里，不进用户那条消息**（`rules/user-facing-copy.md`）：
         * 装配点要在 `TEAM_CONFIG_KEY` 上带一份 `experts`（叠好插件与专家包那一层的
         * 那份）。把它抛到屏幕上，用户读到的是一个他既看不懂、也动不了的键名。
         *
         * **这条路也要善后**：它与 `start-failed` 后果逐字相同（那一项进了进行中、
         * 没人跑它），但它是 `return` 不是 `throw`，注册表因此认为"起来了"，
         * `onStalled` 一次都不会被叫到——少了这一句，本仓最常踩到的那种起不来
         * （成员的专家来源没配上）恰好是唯一还会把项钉死在进行中的那一种。
         */
        recoverStalled(
          item,
          '本轮未提供可用的 Agent 来源，该项从未开始执行',
          (rollback) =>
            `工作项 ${item.id} 指派给团队成员时，本轮未提供可用的 Agent 来源，该项不会被执行。` +
            `请确认该小队的每一位成员都有对应的 Agent 定义。${rollbackNote(rollback)}`,
        );
        return;
      }
      /*
       * **只读的成员也要交得出产出。** 交付与草稿两个落点由装配点算成绝对路径交下来，
       * 成员据此拿到 `extraWritableRoots`；理由整段写在
       * `MemberStarterOptions.extraWritableRoots` 上。
       *
       * 不给就一个根都不开——那时成员手里那两件交付工具是**调用了必然失败**的工具，
       * 而那正是这条接线最不该造出来的东西。
       */
      const extraWritableRoots = teamConfigOf(config)?.extraWritableRoots;
      const starter = createMemberStarter(input.run, config, {
        members: input.members,
        inheritedTools,
        experts,
        ...(input.memberDelegate === undefined ? {} : { delegate: input.memberDelegate }),
        ...(input.memberInstructions === undefined
          ? {}
          : { instructions: input.memberInstructions }),
        ...(extraWritableRoots === undefined ? {} : { extraWritableRoots }),
      });
      /*
       * **发完帧再把它抛回去**：善后（回滚那一项、给用户那条停摆通知）仍归注册表的
       * `onStalled` 管，这里只补上"屏幕上有没有这件事"。咽掉异常会让那一项停在进行中。
       */
      const started = await starter(item, { emit: input.emit }).catch((error: unknown) => {
        reportMemberStartFailure(
          input,
          item,
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      });
      void started.done.then(async (settled) => {
        /*
         * **写回之前过一道「这一项现在还归不归它」的闸**（`work-ownership.ts`）。
         *
         * 编排权那道闸只接在工具面，而这条路直连 `store.apply`。团长在成员还在飞的
         * 时候把这一项改派给别人是一次合法的 `work_update`，且没有任何一处会掐掉
         * 旧成员——不问这一句，它跑完就把**终态**写在一条已经归别人的项上，
         * 新负责人随后的写回还会被幂等分支当成"早就收过尾了"而整份丢掉。
         */
        const tree = state.store;
        if (tree === undefined) {
          return;
        }
        const verdict = await settleGuard({
          store: tree,
          team: teamConfigOf(state.config ?? {})?.config,
          dispatched: item,
        });
        if (verdict.kind === 'reassigned') {
          input.onProblem(reassignedMessage(item.id, verdict.member));
          return;
        }
        await state.settler?.settleMember(item.id, settled);
      });
    },
    /** 掐**这一条**，不是这条会话上所有在飞的成员——级联收尾只收那棵子树。 */
    cancel: (item, reason) => {
      input.members.cancel(item.id, reason);
    },
  };
}

export function createWorkRuntime(input: WorkRuntimeInput): WorkRuntime {
  const state: WorkRuntimeBackfill = {
    settler: undefined,
    config: undefined,
    store: undefined,
    inheritedTools: undefined,
  };

  const jobs = createJobManager({
    runner: input.runner,
    blobs: input.blobs,
    cwd: input.cwd,
    env: input.env,
    shell: input.shell,
    // 箭头把解析推迟到真的收场那一刻——建作业管理器时收尾器还不存在。
    onFinished: (outcome) => {
      if (state.settler === undefined) {
        input.onProblem(
          `后台作业 ${outcome.workId} 结束时，任务清单的收尾组件尚未就绪，结果未写回清单。`,
        );
        return;
      }
      void state.settler.settleJob(outcome);
    },
  });

  const recoverStalled = stalledRecoveryOf(input, state);

  /**
   * 正在派发的那一份工作项，按标识记一手。
   *
   * **只为 `onStalled` 而存在**：那条回调按契约只拿得到 `workId` 与派发键
   * （`StalledWorkDispatch`），而善后的安全边界要比对**执行者本身**——派发键相同、
   * 成员不同（A 改派给 B）在那条回调看来一模一样，据它回滚就会把团长刚做的改派抹掉。
   * 记这一手的开销是一个条目，寿命是一次 `dispatch`。
   */
  const dispatching = new Map<string, WorkItem>();

  const registry = createWorkExecutorRegistry({
    onStalled: (stalled) => {
      /*
       * `onStalled` 的定义（`executors.ts`）恰好就是善后的前提：**这一项进了进行中，
       * 却没有任何东西在跑它**。两种成因（表里没登记 / 起的时候炸了）后果逐字相同，
       * 因此走同一条善后。
       */
      recoverStalled(
        dispatching.get(stalled.workId),
        stalled.kind === 'unregistered'
          ? '这个部署没有登记对应的执行方式，该项从未开始执行'
          : `未能启动：${stalled.message}`,
        (rollback) => stalledMessage(stalled, rollback),
      );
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
      [MEMBER_ASSIGNEE_KIND]: memberExecutor(input, state, recoverStalled),
    },
  });

  /**
   * 交出去的那份注册表：**只多做一件事**——派发期间把这一份工作项记一手，好让
   * `onStalled` 认得出它派的是谁（见 `dispatching`）。
   *
   * 包一层而不是改 `@topos/plugin-work` 的回调签名：那条契约是"判定与副作用分开"，
   * 而"记一手"是宿主自己的善后需要，凭它去动一个跨包接口是把本地问题外溢。
   */
  const tracked: WorkExecutorRegistry = {
    ...registry,
    async dispatch(item): Promise<WorkDispatchOutcome> {
      dispatching.set(item.id, item);
      try {
        return await registry.dispatch(item);
      } finally {
        // **在 `dispatch` 返回时清掉**：`onStalled` 是同步回调，在这之前已经读过了。
        dispatching.delete(item.id);
      }
    },
  };

  return {
    registry: tracked,
    ready(agent, agentConfig): Agent {
      state.config = agentConfig;
      state.inheritedTools = agent.tools;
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
      state.store = store;
      if (store !== undefined) {
        state.settler = createWorkSettler({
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
