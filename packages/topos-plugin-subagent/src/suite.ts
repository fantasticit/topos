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
import {
  AGENT_PRE_STEP,
  resolveExpert,
  type AgentConfig,
  type Disposer,
  type ExpertSource,
  type InputResponder,
  type ResolvedExpert,
  type RunContext,
  type Tool,
} from '@topos/core';
import {
  subagentReportEvent,
  subagentStartedEvent,
  subagentStatusEvent,
  type SubagentEvent,
} from '@topos/core/protocol';
import {
  createWorkStoreFor,
  publishingWorkStore,
  workStoreFor,
  type WorkStore,
} from '@topos/plugin-work';

import { createChildSessionStarter, type ChildSessionStarterOptions } from './child.js';
import { createReportInbox, deliverPendingReports, type ReportInbox } from './report.js';
import { createSubagentRegistry, type SubagentLaunch, type SubagentRegistry } from './registry.js';
import { closeSubagentContainer, createSubagentTools } from './tools.js';

export interface SubagentSuiteConfig {
  /** 专家配置的来源。**必填**：没有专家就没有子代理——它是"以什么身份去干"的答案。 */
  readonly experts: ExpertSource;
  /**
   * 专家包带来的那些**正文**，按专家名索引（`expertDefinitionsOf`）。
   *
   * 与 `experts` 分开而不是合成一个：那一份是「以什么身份去干」的**配置**，这一份是
   * 「它是谁、它怎么干活」的**正文**，而正文进不了 `ExpertConfig`（core 的
   * `expert/types.ts`：配置是数据不是代码）。不给即所有子代理照旧用宿主的人格。
   */
  readonly definitions?: ChildSessionStarterOptions['definitions'] | undefined;
  /** 运行时实例标识。孤儿判定靠它，多实例部署下必须逐实例不同。 */
  readonly lifecycleId: string;
  /** 子代理标识的生成。由调用方给——组合根不该为此依赖 `node:crypto`。 */
  readonly newId: () => string;
  readonly maxDepth?: number | undefined;
  /** 子代理的模型档位映射。不给即与父代理同一个模型。 */
  readonly modelOf?: ChildSessionStarterOptions['modelOf'] | undefined;
  readonly maxTurns?: number | undefined;
  /** 子代理的失败预算与重试预算。不给即继承库的保守缺省（理由见 `child.ts` 那两格）。 */
  readonly maxToolFailures?: number | undefined;
  readonly maxRetryableFailures?: number | undefined;
  /**
   * 宿主的提问应答通道。**给了它，`subagent_start` 每一次派发之前都会问用户一句**
   * （展示专家名与任务说明全文）；**不给即这一档确认不存在**，行为与它落地之前一字不差。
   *
   * 与 `preview.seam` 那个样板同形：定义在这里、提供方由宿主传、不接的结果是明确的
   * 降级而不是错误。理由与两条判定写在 `tools.ts` 的 `dispatchRefusal` 上。
   */
  readonly ask?: InputResponder | undefined;
  /**
   * 工作项存储。**不给就问 `@topos/plugin-work` 要本次运行那一份**。
   *
   * 它此前是"调用方给的那一份 `ToolSuite.workStore`，不给就现造一个并自己包上发布层"。
   * 外置之后 core 不再持有工作项存储，而"同一次运行只有一份"这条要求一个字没变——
   * 现在由 `workStoreFor(run, config)` 按运行记忆一份来兑现，谁问都是同一个实例。
   * 各造一份的后果照旧：两份 `previous` 基线互不知情，一方写完另一方下次 diff
   * 会把早就存在的项报成一次刚发生的新增。
   *
   * 留着这个覆盖口是给用例用的（喂一份假存储），产线两个宿主都不传。
   */
  readonly workStore?: WorkStore | undefined;
  /** 派生运行按权限档位取得的额外可写根。 */
  readonly extraWritableRootsByMode?: ChildSessionStarterOptions['extraWritableRootsByMode'];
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

/**
 * 一次子代理执行的**起与停**。
 *
 * 从 `createSubagentSuite` 里提出来是因为它自成一块（一个 spec 进去、一个
 * `SubagentLaunch` 出来），而那份装配函数已经到了 100 行上限。
 */
function launchOne(deps: {
  readonly spec: Parameters<SubagentRegistry['start']>[0];
  readonly resolve: (name: string) => Promise<ResolvedExpert>;
  readonly starter: ReturnType<typeof createChildSessionStarter>;
  readonly emit: (event: SubagentEvent) => void;
}): SubagentLaunch {
  const { spec, resolve, starter, emit } = deps;
  let abort: ((reason?: string) => void) | undefined;
  /*
   * **在专家解析完成之前被叫停，也得算数。**
   *
   * `abort` 要等 `starter()` 返回才有值，而专家配置是从盘上读的：用户在
   * `subagent_start` 之后立刻按停止，那一下打在 `undefined` 上，子代理照常
   * 起来跑完，账本还会把它记成一次正常完成的执行。
   */
  const stop: { requested: boolean; reason: string | undefined } = {
    requested: false,
    reason: undefined,
  };
  const done = (async () => {
    const expert = await resolve(spec.expert).catch((error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error));
    });
    if (stop.requested) {
      return { ok: false as const, summary: '', reason: stop.reason ?? '被中断' };
    }
    /*
     * **专家解析成功之后才报"起来了"**：名字拼错时它从来没跑起来过，
     * 报一条 `started` 再报一条 `failed`，界面上会先闪出一个根本不存在的子代理。
     */
    emit(
      subagentStartedEvent({
        id: spec.id,
        expert: spec.expert,
        /*
         * **恒为一次性**：运行时那一侧的「形态」已经删了（`types.ts` 里那段说明），
         * 今天派出去的每一个子代理都是干完即止。协议的 `mode` 字段留着不动——
         * 协议 v1 只增不减，收回它要抬主版本（`protocol/subagent.ts` 的后记）。
         */
        mode: 'one-shot',
        task: spec.task,
      }),
    );
    /*
     * 上面那次检查与这里之间**没有 await**（`emit` 与 `starter` 都是同步的），
     * 所以不需要在这里再补一次判断——补了也永远不会为真，而一段永远不为真的
     * 代码会让上面那条真正的守卫在变异检验里杀不死（实测：删掉它，用例照绿）。
     */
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
    abort: (reason?: string) => {
      stop.requested = true;
      stop.reason = reason;
      abort?.(reason);
    },
  };
}

/**
 * 没人给 store、这次部署也没装工作项面时现造一份，**并且包上发布层**。
 *
 * 有事件出口就包，没有就不包——包了也没地方发。
 */
function publishedWorkStore(run: RunContext, base: AgentConfig): WorkStore {
  const store = createWorkStoreFor(run);
  const emit = base.events;
  return emit === undefined ? store : publishingWorkStore({ store, emit });
}

export function createSubagentSuite(
  run: RunContext,
  base: AgentConfig,
  config: SubagentSuiteConfig,
  knownToolNames: readonly string[],
): SubagentSuite {
  const inbox = createReportInbox();
  const resolve = expertResolver(config, knownToolNames);
  /*
   * **不把父代理的事件出口交给子代理。**
   *
   * 协议次版本 9 的裁决原话：「中间过程一条都不上线……把它内部的消息与工具事件
   * 搬进同一条帧流等于在传输层拆墙——帧数随其步数线性膨胀，而并发两个子代理时
   * 「同一通道至多一个未结束文本段」这条约定当场破掉。」
   *
   * 此前这里正是那么干的，且**不带任何标记**（帧头 `runId` 还是父运行的）。实测
   * 后果就是裁决预言的那一条：界面按"最后一行同类且未定稿"合并增量，父子两股
   * 思考逐字拼进同一行，读出来是一段乱码。
   *
   * 子代理的中间过程仍然留得住——它落在自己的会话日志里（`childSessionIdOf` 那份，
   * 排障按标识就找得到）。上线的只有下面那三个事件。
   */
  const starter = createChildSessionStarter(run, base, {
    ...(config.modelOf === undefined ? {} : { modelOf: config.modelOf }),
    ...(config.maxTurns === undefined ? {} : { maxTurns: config.maxTurns }),
    ...(config.maxToolFailures === undefined ? {} : { maxToolFailures: config.maxToolFailures }),
    ...(config.maxRetryableFailures === undefined
      ? {}
      : { maxRetryableFailures: config.maxRetryableFailures }),
    /*
     * **专家包的正文递到底**：少这一行，`childAgentConfig` 那个按名取的查表永远
     * 取到 `undefined`，而现象是「派出去的专家用的仍是宿主的人格」——零报错。
     */
    ...(config.definitions === undefined ? {} : { definitions: config.definitions }),
    ...(config.extraWritableRootsByMode === undefined
      ? {}
      : { extraWritableRootsByMode: config.extraWritableRootsByMode }),
  });

  /**
   * 子代理在父流上**唯一**的三条痕迹。
   *
   * 它们此前一条都没人发（三个工厂全仓零调用者），于是父代理这边完全看不出有
   * 东西在跑——用户问"有什么任务正在进行"，界面答不上来。
   *
   * `parentId` 一律不写：本层起的都是根子代理（子代理自己起不了子代理，
   * `childAgentConfig` 把 `work` 掐了），而协议里「没有父标识」正是根的表达。
   */
  const emit = (event: SubagentEvent): void => {
    base.events?.(event);
  };

  /**
   * 账本要的启动函数。
   *
   * **专家解析失败要变成一次失败的执行，而不是抛给账本**：账本记的是"这个子代理
   * 怎么了"，而"专家名拼错了"正是它该记下来的一种收场——抛出去的话，
   * 工作项会停在进行中，而它从来没跑起来过。
   *
   * **但这条路不再是拼错名字的主闸。** 它做不了主闸，因为 `SubagentLauncher` 是同步的
   * （`(spec) => SubagentLaunch`）而配置从盘上读：解析只能发生在下面那个已经起跑的
   * 异步体里，而那时工作项早就建好、`subagent_start` 也早就返回 `ok:true` 了。主闸
   * 因此提到了工具面（`tools.ts` 的 `resolveExpert`），这里留着的是**同一份缓存**
   * 的第二次 await 与它的兜底——闸放行之后配置才被改掉，仍要有人如实收场。
   */
  const launch = (spec: Parameters<SubagentRegistry['start']>[0]): SubagentLaunch =>
    launchOne({ spec, resolve, starter, emit });

  /*
   * **优先要本次运行那一份**（`workStoreFor` 按运行记忆一份，包过发布层与派发层）；
   * 这次部署没装工作项面时**现造一份并自己包上发布层**。
   *
   * 后一条与外置之前逐字同义（那时是 `publishedWorkStore(run, base)`）：子代理账本的
   * 写入必须也发 `work.delta`，否则「派个 researcher 去查」建出来的工作项一帧都不上线，
   * 界面的任务列表看不到它。**但优先用前者**——两个实例各有各的基线，一方写完另一方
   * 下次 diff 会把早就存在的项报成一次刚发生的新增。
   */
  const workStore = config.workStore ?? workStoreFor(run, base) ?? publishedWorkStore(run, base);
  const registry = createSubagentRegistry({
    store: workStore,
    launch,
    lifecycleId: config.lifecycleId,
    ...(config.maxDepth === undefined ? {} : { maxDepth: config.maxDepth }),
    // 结局进收件箱。**收件箱一律静默**（`report.ts` 第一条纪律：完成时只入队，既不喊人
    // 也不往父代理的流里写）——「投递方式」这个概念已经整个删掉，没有第二种走法可选。
    onSettled: (report) => {
      /*
       * 收尾要发**两条**，不是一条。
       *
       * `status` 回答"它怎么收的尾"，`report` 回答"它得出了什么"——协议把两者分开
       * 正是因为中途接入的消费者可能只拿得到后者。合成一条，界面就得从有没有
       * `summary` 去猜阶段，而 JSON 里"没写"与"被清空"是同一种形态。
       */
      emit(
        subagentStatusEvent({
          id: report.id,
          status: report.status,
          ...(report.reason === undefined ? {} : { reason: report.reason }),
        }),
      );
      emit(
        subagentReportEvent({
          id: report.id,
          status: report.status,
          /*
           * **专家名跟着报告一起上线**（协议次版本 24）。账本收尾时把 `SubagentSpec.expert`
           * 原样带出来，这里只是搬运——不从别处再取一份，两处各取一份迟早漂移。
           *
           * 实时这条路上它不是刚需（`subagent.started` 早就带过一次，界面按标识归位到
           * 同一行）。**它是为回放那条路开的格子**：日志里没有 `subagent.started`，
           * 报告是唯一的载体。两条路发同一份形状，界面就只有一套合并规则要维护。
           *
           * 没点专家（通用子代理）时**不写这个键**，理由与下面的定位符一字不差。
           */
          ...(report.expert === undefined ? {} : { expert: report.expert }),
          summary: report.summary,
          ...(report.locator === undefined ? {} : { locator: report.locator }),
        }),
      );
      inbox.submit(report);
      /*
       * **容器由建它的那一处收尾**（`tools/subagent-tools.ts`）：账本不认识"容器"
       * 这个概念，它只知道自己被给了一个 `parentId`。不收的话，派过一次专家的会话里
       * 那条分组项永远停在 `pending`，而界面判"这份清单还在跑"靠的正是它。
       *
       * **排在结局登记之后、且咽掉自己的错**：结局是不能丢的那一件，容器状态是一条
       * 分组项的显示。让后者抛出去，前者会连坐——而这条回调正跑在一次收尾的路径上。
       */
      return closeSubagentContainer(workStore).catch(() => undefined);
    },
  });

  return {
    registry,
    inbox,
    tools: createSubagentTools({
      registry,
      work: workStore,
      newId: config.newId,
      /*
       * **与 `resolve` 读的是同一个来源对象**（上面 `expertResolver(config, …)` 闭的
       * 就是 `config.experts`）。各给一份的话，`subagent_experts` 会列出一批
       * `subagent_start` 派不出去的名字，而两处都不报错。
       */
      experts: config.experts,
      /*
       * **与起子代理时用的是同一个解析器**（上面那个按名缓存 `Promise` 的 `resolve`）。
       * `subagent_start` 拿它在建任何东西之前先 await 一次——那一步就是"拼错名字
       * 不再是假成功"的全部（理由写在 `tools.ts` 的 `resolveExpert` 上）。
       *
       * 同一个才不多读一次盘：工具那一次 await 之后，`launchOne` 拿到的是同一个
       * 已完成的 `Promise`。各给一份的话，同一份配置读两遍，而两遍之间用户改了文件
       * 就会出现"查得过、派不出去"。
       */
      resolveExpert: resolve,
      /*
       * **派发前那一次确认的通道**。不给即整档不存在（`SubagentSuiteConfig.ask`），
       * 因此这里照 `exactOptionalPropertyTypes` 的规矩条件展开，而不是递一个 `undefined`。
       */
      ...(config.ask === undefined ? {} : { ask: config.ask }),
      /*
       * **中止信号从这一层给**：工具面拿不到 `RunContext`，只有这里握着 `run.signal`。
       *
       * **它今天一次都没被兑现，如实记在这里。** 信号一路传到 `ask(request, { signal })`，
       * 而两个组合根的应答方**都只接 `request` 一个形参、把 `context` 整个丢掉**
       * （`topos-host` 的 `run-driver.ts`、`topos-cli` 的 `runtime-run-body.ts`）。
       * 桌面上用户按停之后那道题之所以不会一直挂着，靠的是收尾时的 `dropSession`，
       * 与这个信号无关。
       *
       * 仍然递：这是应答方**接得到**它的唯一途径，哪天谁想按信号收场就不必再改一遍
       * 这条链。样板 `install-tool.ts` 是同一形态、同一处境。
       */
      signal: run.signal,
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
