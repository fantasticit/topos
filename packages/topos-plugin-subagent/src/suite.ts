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
  TOOLS_PRE_EXECUTE,
  combineDisposers,
  parseExpertConfig,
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
  createWorkStoreFor,
  publishingWorkStore,
  workStoreFor,
  type WorkStore,
} from '@topos/plugin-work';

import { createSubagentAdopter, type SubagentAdopter } from './adopt.js';
import { createChildSessionStarter, type ChildSessionStarterOptions } from './child.js';
import { createSubagentPresenter, type SubagentPresenter } from './presenter.js';
import { attachSubagentToolCards } from './tool-cards.js';
import {
  createReportInbox,
  deliverPendingReports,
  type ReportDeliveryResult,
  type ReportInbox,
} from './report.js';
import { createSubagentRegistry, type SubagentLaunch, type SubagentRegistry } from './registry.js';
import { childSessionIdOf } from './session-id.js';
import {
  SUBAGENT_START_TOOL,
  SUBAGENT_TOOL_NAMES,
  closeSubagentContainer,
  createSubagentTools,
} from './tools.js';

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
  /**
   * 这次运行自己在子代理链上的深度：主运行不给（即 0），子代理的派生配置里由 `child.ts`
   * 逐层加一。它同时决定两件事——账本从哪一层起数，与派生出去的运行还留不留这块能力。
   */
  readonly depth?: number | undefined;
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
  /** 推进到进行中的专家项由它接手（工作项执行体调，见 `adopt.ts`）。 */
  readonly adopt: SubagentAdopter;
  readonly inbox: ReportInbox;
  /** 把收件箱里的报告落进父代理日志（步首与运行收场共用这一份装配）。 */
  deliver(): Promise<ReportDeliveryResult>;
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
  texts: ExpertSource,
  knownToolNames: readonly string[],
): (name: string) => Promise<ResolvedExpert> {
  const cache = new Map<string, Promise<ResolvedExpert>>();
  return (name) => {
    const hit = cache.get(name);
    if (hit !== undefined) {
      return hit;
    }
    const pending = resolveExpert({ name, source: texts, knownToolNames });
    cache.set(name, pending);
    return pending;
  };
}

/**
 * 按名缓存配置**文本**的来源：解析专家与给卡片取称呼读的是同一份文本，一次运行内同一个专家
 * 只读一次盘。
 */
function cachedTexts(source: ExpertSource): ExpertSource {
  const cache = new Map<string, Promise<string | null>>();
  return {
    ...source,
    load(name) {
      const hit = cache.get(name);
      if (hit !== undefined) {
        return hit;
      }
      const pending = source.load(name);
      cache.set(name, pending);
      return pending;
    },
    list: () => source.list(),
  };
}

/**
 * 卡片上的**称呼**：专家配置里的职业名（`profession`，内置专家的中文名就是它），缺席即专家标识。
 * 与 `expertResolver` 同一个缓存作用域（一次运行）；读不出、解析不过都退到标识，不让一张卡片
 * 的称呼拖垮一次派发。
 */
function titleResolver(source: ExpertSource): (name: string) => Promise<string> {
  const cache = new Map<string, Promise<string>>();
  return (name) => {
    const hit = cache.get(name);
    if (hit !== undefined) {
      return hit;
    }
    const pending = source
      .load(name)
      .then((text) => (text === null ? name : (parseExpertConfig(text, name).profession ?? name)))
      .catch(() => name);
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
  readonly titleOf: (name: string) => Promise<string>;
  readonly presenter: SubagentPresenter;
}): SubagentLaunch {
  const { spec, resolve, starter, titleOf, presenter } = deps;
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
    const title = await titleOf(spec.expert);
    if (stop.requested) {
      return { ok: false as const, summary: '', reason: stop.reason ?? '被中断' };
    }
    /*
     * **专家解析成功之后才发开始那张卡**：名字拼错时它从来没跑起来过，先画一张「运行中」再改成
     * 「失败」，界面上会先闪出一个根本不存在的子代理。
     */
    presenter.started(spec, title);
    /*
     * 上面那次检查与这里之间**没有 await**（`started` 与 `starter` 都是同步的），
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
  const texts = cachedTexts(config.experts);
  /*
   * **本包自己的三件工具也算「本次装配已注册」**：它们正由这一次安装并回工具表，只是
   * `knownToolNames` 取自安装之前那张表。不算进来的话，白名单里写了 `subagent_*` 的专家
   * 一律被当成声明了未注册的工具而派不出去——深度允许它再派一层时也一样。
   */
  const resolve = expertResolver(texts, [...knownToolNames, ...SUBAGENT_TOOL_NAMES]);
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
   * 排障按标识就找得到）。上线的只有本插件自己的那张卡（`presenter.ts`）。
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
   * 子代理在父流上**唯一**的痕迹：开始与收尾各一张完整卡（`presenter.ts`）。
   *
   * 父代理这边要看得出有东西在跑——用户问"有什么任务正在进行"，界面得答得上来。
   */
  const presenter = createSubagentPresenter({
    ...(base.events === undefined ? {} : { emit: base.events }),
    childSessionIdOf: (subagentId) => childSessionIdOf(run.session.sessionId, subagentId),
  });
  const titleOf = titleResolver(texts);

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
    launchOne({ spec, resolve, starter, titleOf, presenter });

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
    ...(config.depth === undefined ? {} : { baseDepth: config.depth }),
    // 结局进收件箱。**收件箱一律静默**（`report.ts` 第一条纪律：完成时只入队，既不喊人
    // 也不往父代理的流里写）——「投递方式」这个概念已经整个删掉，没有第二种走法可选。
    onSettled: (report) => {
      // 收尾那张卡：终态、结论、原因一次给全（本插件是唯一且有序的生产者）。
      presenter.settled(report);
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

  const deliver = (): Promise<ReportDeliveryResult> =>
    deliverPendingReports({
      log: run.session.log,
      inbox,
      parentSessionId: run.session.sessionId,
      titleOf: (report) => presenter.titleOf(report.id),
    });

  return {
    registry,
    adopt: createSubagentAdopter({
      registry,
      resolveExpert: resolve,
      ...(config.ask === undefined ? {} : { ask: config.ask }),
      signal: run.signal,
    }),
    inbox,
    deliver,
    tools: createSubagentTools({
      registry,
      work: workStore,
      newId: config.newId,
      /*
       * **与 `resolve` 读的是同一个来源对象**（上面 `cachedTexts(config.experts)` 包的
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
      /*
       * **派出它的那次调用**：卡片吸收那张工具卡要它（理由见 `presenter.ts` 的文件头）。
       */
      callIdOf: (input) => presenter.callIdOf(input),
      dispatched: (subagentId, callId) => {
        presenter.dispatched(subagentId, callId);
      },
    }),
    attach(): Disposer {
      const bus = run.session.workspace.process.registry.events;
      const delivering = bus.use(AGENT_PRE_STEP, async (payload, next) => {
        // 步首排空收件箱：静默入库的报告在这一刻变成父代理看得见的东西。
        // 失败不终止轮次——少看一眼报告，比把一次跑得好好的运行打死便宜得多。
        await deliver().catch(() => undefined);
        void payload;
        return next();
      });
      const calls = bus.use(TOOLS_PRE_EXECUTE, async (payload, next) => {
        if (payload.runId === run.runId && payload.call.name === SUBAGENT_START_TOOL) {
          presenter.noteCall(payload.input, payload.call.callId);
        }
        return next();
      });
      // 派出 / 等待两张工具卡的同键吸收卡（称呼与子代理卡同一个解析器，见 `tool-cards.ts`）。
      const toolCards = attachSubagentToolCards({
        run,
        emit: base.events,
        expertTitleOf: titleOf,
        subagentTitleOf: (id) => presenter.titleOf(id),
      });
      return combineDisposers(delivering, calls, toolCards);
    },
  };
}
