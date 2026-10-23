/**
 * 子代理的模型工具面：`subagent_start` / `subagent_wait` / `subagent_experts`。
 *
 * 这里从前还有第四件 `subagent_ask`（向可续子代理追问）。**整个删了**：它背后那条路
 * 从来没接通过（产线的启动器不给 `ask`），而它的描述仍在对模型说"它保留着自己的
 * 上下文，不必重述背景"——一件永远失败的工具摆在工具表里，比没有这件工具更贵。
 * `subagent_start` 的 `mode` 入参跟着一起删：两个取值走不到不同的地方。
 *
 * **何时派的判据只在 `prompts/66-subagent.md` 里说一遍。** 工具描述只写它是什么、
 * 参数是什么：同一条规则在节里与描述里各说一遍，两处迟早分叉（从前描述里写的是
 * 「输入输出比超过十比一才值得」，而节里写的是「任一条件即派」）。
 *
 * 一处必须显式处理的硬约束：**工作项树的根层恒为串行**（`work/tree.ts` 的不变量，
 * 且刻意没有开关）。于是两个根级子代理不能同时在飞。要并发就必须先有一个
 * 标了「本层可并行」的父项把它们收进去——本模块**显式建这个容器项**，
 * 而不是让账本层偷偷去放松树的不变量。容器是一条真实、可见、可审计的工作项，
 * 模型与用户在树上都看得到它。
 *
 * 另一处：**两个"点名"入口都必须先确认那个名字/标识存在，再动手。** `subagent_start`
 * 的专家名与 `subagent_wait` 的子代理标识从前都是"照单收下"，各自变成一种假成功
 * （前者返回「已起子代理」并在树上留下一条从没跑起来的失败记录，后者返回「没有在飞的
 * 子代理」而真正派出去的那位还在跑）。两条的理由分别写在 `SubagentToolsOptions.resolveExpert`
 * 与 `unknownIdProblem` 上。
 */
import {
  ExpertError,
  expertCatalogOf,
  type ExpertSource,
  type InputRequest,
  type InputResponder,
  type ResolvedExpert,
  type Tool,
  type ToolInputSchema,
  type ToolResult,
} from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import {
  isTerminalStatus,
  sameWorkAssignee,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import type { SubagentRegistry } from './registry.js';
import { SubagentError, subagentParamsOf } from './types.js';

export const SUBAGENT_TOOL_NAMES = ['subagent_start', 'subagent_wait', 'subagent_experts'] as const;

/** 派出子代理的那件工具：卡片吸收的就是它的工具卡。 */
export const SUBAGENT_START_TOOL = SUBAGENT_TOOL_NAMES[0];
/** 等待子代理收尾的那件工具：它的工具卡由同键吸收卡接替（`tool-cards.ts`）。 */
export const SUBAGENT_WAIT_TOOL = SUBAGENT_TOOL_NAMES[1];
export type SubagentToolName = (typeof SUBAGENT_TOOL_NAMES)[number];

/** 并发容器项的标识与标题。**固定标识**：同一次会话里复用同一个容器，不是每次新建一个。 */
export const SUBAGENT_CONTAINER_ID = 'subagents';

/**
 * 重发入参的名字。**导出是刻意的**：`prompts/66-subagent.md` 要把这句纪律写给模型看，
 * 而这一节吃过的亏正是写了一条模型执行不了的约束（当时那句话要求的东西 `subagent_start`
 * 压根没有对应入参；那时它还叫 `34-subagent.md`，仓里那些讲"老账"的注释指的就是它）。
 * 把名字钉成一个常量，提示词那一侧的用例就能与工具面绑死：任一边先改，装配用例当场红。
 */
export const SUBAGENT_RETRY_OF_FIELD = 'retry_of';

/**
 * 同一件事最多重发几次。
 *
 * 两次之后仍然失败，问题几乎必然不在"再试一次"能解决的那一层（任务描述错了、
 * 依赖不在、目标压根不存在），而**自动重发的代价是线性烧钱且不会自己停**。
 * 上限落在工具面而不是提示词里：它是一个计数，模型忘了就没了，且事后分不清是
 * "它没遵守"还是"机制坏了"。到顶之后的出路只有一条——把情况说给用户听。
 */
export const MAX_SUBAGENT_RETRIES = 2;

/**
 * 派发确认那道题的两个选项。**摆放顺序是安全属性，见 `confirmRequest`。**
 *
 * 转出是给**用例**用的：桌面与命令行两侧的接线用例都要按同一个 id 认人，抄一份字面量
 * 到用例里，改名那天用例仍然绿着而工具会在「用户明明点了同意」的情况下拒绝派发。
 *
 * **产线代码里没有第二个引用点**：两个宿主的界面都把请求里的 id 原样回递，不认识
 * 这两个字面量（`SKILL_INSTALL_CHOICES` 的处境一字不差）。
 */
export const SUBAGENT_DISPATCH_CHOICES = { yes: 'dispatch', no: 'reject' } as const;

export interface SubagentToolsOptions {
  readonly registry: SubagentRegistry;
  /** 建容器项要用它。与账本共用同一份存储。 */
  readonly work: WorkStore;
  /** 子代理标识的生成。**由调用方给**：本模块不依赖 `node:crypto`。 */
  readonly newId: () => string;
  /**
   * 专家来源。`subagent_experts` 按它列清单。
   *
   * **与 `SubagentSuiteConfig.experts` 必须是同一个对象**：清单与解析各读一份的话，
   * 模型会拿到一份"清单里有、派不出去"的名单，而两处都不报错。
   */
  readonly experts: ExpertSource;
  /**
   * 专家解析。`subagent_start` 在**建任何东西之前**先 await 一次。
   *
   * ## 为什么它必须在这一层，而不是留给账本
   *
   * 专家配置从盘上读（异步），而 `SubagentLauncher` 是同步的（`(spec) => SubagentLaunch`）。
   * 于是解析只能发生在 `launch().done` 那个已经起跑的异步体里——而那时工作项早就建好、
   * 工具也早就返回 `ok:true` 了。实测形态：拼错一个名字得到「已起子代理 #…」，真相
   * 一整轮之后随失败报告回来，树上还留着一条**从来没跑起来过**的 `failed` 记录。
   *
   * 把这一步提到工具面，三件事同时成立：当场失败、报错自带可选项（`resolveExpert` 本来
   * 就把可选项写在 `expert-not-found` 里）、以及**一条工作项都不落**。
   *
   * ## 代价：零次额外读盘
   *
   * **必须与起子代理时用的是同一个解析器**（`suite.ts` 的 `expertResolver` 按名缓存
   * `Promise`）。同一个的话，这一次 await 之后 `launchOne` 拿到的是同一个已完成的
   * `Promise`，多出来的开销是一次 Map 查表；各给一份的话，同一份配置读两遍，
   * 而两遍之间用户改了文件就会出现"查得过、派不出去"。
   *
   * **不做成可选**：缺省即跳过校验，等于把这个缺陷改成"某些装配下还在"，而那种
   * 半成立的修复没有任何地方报得出来（`resolveExpert` 自己的 `knownToolNames` 上
   * 写着同一条理由）。
   */
  readonly resolveExpert: (name: string) => Promise<ResolvedExpert>;
  /**
   * 宿主的提问应答通道。**不给即这一档确认不存在**——不是"默认放行"。
   *
   * 与本仓「不给某个键即整块不装」是同一条：给不给由组合根决定，而没有传它的部署
   * 行为与这一档落地之前一字不差。给了就**每次都问**，本期不做开关——一个能关掉的
   * 确认闸，等于把"这次要不要问"变成又一件要在两个宿主上各配一遍的事。
   */
  readonly ask?: InputResponder | undefined;
  /** 本次运行的中止信号，透传给应答通道。不给就等于用户按停之后那道题还挂着。 */
  readonly signal?: AbortSignal | undefined;
  /** 这份入参属于哪次调用（卡片吸收工具卡用）。不给即卡片不吸收。 */
  readonly callIdOf?: ((input: unknown) => string | undefined) | undefined;
  /** 账本将要起这名子代理：它由哪次调用派出。 */
  readonly dispatched?: ((subagentId: string, callId: string | undefined) => void) | undefined;
}

const START_SCHEMA: ToolInputSchema = {
  properties: {
    expert: { description: '专家名。决定它的工具面、提示词与文件效果模式。', type: 'string' },
    [SUBAGENT_RETRY_OF_FIELD]: {
      description: '这次是哪一个失败子代理的重发，填它的标识。原项会被改成已取消并注明由谁接手。',
      type: 'string',
    },
    task: {
      description: '交给它的任务。**这是它唯一的输入**——它看不到你的历史，把话说全。',
      type: 'string',
    },
  },
  required: ['expert', 'task'],
  type: 'object',
};

const WAIT_SCHEMA: ToolInputSchema = {
  properties: {
    id: {
      description: '只等这一个。不给就是等当前在飞的全部。',
      type: 'string',
    },
  },
  required: [],
  type: 'object',
};

/** 并发容器：**标了本层可并行**，否则同层第二个子代理会被 `layer-busy` 拦下。 */
function containerItem(): WorkItem {
  return {
    id: SUBAGENT_CONTAINER_ID,
    title: '子代理',
    /*
     * **`pending` 而不是 `in_progress`**：容器是一条分组项，不是"正在干的活"。
     *
     * 建成进行中的话它就占住了根层那**唯一**一个名额，而根层恒为串行、且没有
     * 任何东西会收尾这个容器。两个方向都实测炸过：模型先开了自己的根层任务再派
     * 专家，建容器被 `layer-busy` 拒；反过来先派专家，这个会话里它就再也开不了
     * 自己的任务，而拒绝理由还建议它「把 subagents 推进终态」——那会级联取消，
     * 把正在飞的子代理一起干掉。
     */
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    // 这一个字段就是"两个子代理能同时在飞"的全部理由。把它放在一条**可见的**
    // 工作项上，而不是让账本层在背地里绕过不变量——后者会让树的规则变成
    // "看情况成立"，而那种规则等于没有规则。
    parallelChildren: true,
  };
}

/** 一次写入被拒时的那句话。原样抬出树那一侧的理由，见下方 `ensureContainer` 的说明。 */
function reasonOf(result: Awaited<ReturnType<WorkStore['apply']>>): string | undefined {
  return result.ok ? undefined : `建不出子代理容器项：${result.message}`;
}

const containerLocks = new WeakMap<WorkStore, Promise<unknown>>();

/** 串行化同一份账本上的「开容器 + 建子项」与「确认空容器 + 关闭」。 */
function withContainerLock<T>(work: WorkStore, task: () => Promise<T>): Promise<T> {
  const previous = containerLocks.get(work) ?? Promise.resolve();
  const next = previous.then(task, task);
  containerLocks.set(
    work,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

/** 容器此刻在不在、开着没有。这就是 `ensureContainer` 要建立的**后置条件**。 */
async function containerReady(work: WorkStore): Promise<boolean> {
  const existing = (await work.load()).find((item) => item.id === SUBAGENT_CONTAINER_ID);
  return existing !== undefined && !isTerminalStatus(existing.status);
}

/** 按当前状态挑一次写：没有就建，终态就重开，开着就什么都不写。 */
async function openContainer(work: WorkStore): Promise<string | undefined> {
  const existing = (await work.load()).find((item) => item.id === SUBAGENT_CONTAINER_ID);
  if (existing === undefined) {
    /*
     * 原样抬出树那一侧的理由：它已经说清了是谁挡着、出路是什么。在这里翻译一遍
     * 只会让同一件事有两种说法（与 `subagent/registry.ts` 的 `commit` 同规矩）。
     */
    return reasonOf(await work.apply([{ kind: 'create', item: containerItem() }]));
  }
  /*
   * 上一批人都回来之后容器进了终态（`closeSubagentContainer`）。**终态项不得带着
   * 活后代**，因此这一批直接往下挂会被 `parent-terminal` 拒——重新打开它，
   * 而不是另起一个容器：同一次会话里容器只有一条，标识固定。
   */
  return isTerminalStatus(existing.status)
    ? reasonOf(await work.apply([{ kind: 'reopen', id: SUBAGENT_CONTAINER_ID }]))
    : undefined;
}

/**
 * 确保容器项在、且不是终态。已经在且还开着就什么都不做。
 *
 * **返回值必须看**：不看的话，建容器被树拒掉之后这里照样往下走，随后 `registry.start`
 * 拿一个不存在的父项去挂，最终抛出来的是「父项 subagents 不存在」——与真实原因
 * （某条不变量把它拦了）毫无关系，而模型正是要据此改道的人。实测踩过这一条。
 *
 * **写失败之后必须复查后置条件，不能直接把失败抬出去。** 「先读状态、再挑一次写」这两步
 * 之间没有原子性，而同一条模型响应里的多个 `subagent_start` 是**真并发**的
 * （`loop/pipeline.ts` 的 `planLanes`：非写类工具一个调用一条车道）。于是一次分工派 4 个人时：
 *
 *  - 容器还没建过 → 4 个人同时读到"不在"，接着同时去建**同一个固定标识**的容器。
 *    `WorkStore.apply` 只把写串行化了，第一个建成，剩下 3 个撞 `duplicate-id`；
 *  - 上一批已经收尾、容器进了终态 → 4 个人同时去 `reopen`，第一个开成，
 *    剩下 3 个看到的已经不是终态，撞 `illegal-transition`。
 *
 * 两条路都是实测原话「4 个并发只有 1 个成功，其余 3 个由于容器冲突被拒绝」的来源。
 * 而**输掉这场竞争根本不是一次失败**：我们要的从来不是"这一次写由我落成"，是"容器开着"，
 * 而赢的那个人已经替所有人把它办成了。所以这里复查的是那个条件本身，不是去认领码
 * ——认码要枚举"哪些码算无害"，漏一个就复发，多认一个就把真故障吞掉。
 */
async function ensureContainer(work: WorkStore): Promise<string | undefined> {
  const problem = await openContainer(work);
  if (problem === undefined) {
    return undefined;
  }
  // 条件成立就当没事发生；仍不成立才把树给的理由抬出去——那时它是真的建不出来。
  return (await containerReady(work)) ? undefined : problem;
}

/**
 * 派出去的人**都回来了**，就收掉容器项。
 *
 * 容器建成 `pending` 是对的（理由见 `containerItem`），但没有任何东西收尾它的话，
 * 派过一次专家的会话里它就永远停在"没干完"——而界面判"这份清单还在跑"靠的正是
 * 「有一项不是终态」。实测原话：「任务都结束了，之前展示的任务列表、子代理啥的
 * 还在运行中、pending」。
 *
 * **还有人在飞就一个字都不改**：终态不变量会把活着的后代整批级联成 `cancelled`，
 * 那等于用一次界面修饰去掐正在跑的子代理。
 *
 * 全部失败也照样记 `done`：容器是一条**分组项**，它回答的是"这一批还有没有人在飞"，
 * 不是"这一批干成了没有"。各人自己的结局在各人那一行上，一个字没动。
 *
 * 收尾被树拒掉时**咽掉**：调用点是一个子代理的收尾回调，那条路径上没有人在等这个
 * 结果，把它抛出去只会让一次本来成功的收尾变成一次失败的收尾。
 */
export async function closeSubagentContainer(work: WorkStore): Promise<void> {
  return withContainerLock(work, async () => {
    const items = await work.load();
    const container = items.find((item) => item.id === SUBAGENT_CONTAINER_ID);
    if (container === undefined || isTerminalStatus(container.status)) {
      return;
    }
    const flying = items.some(
      (item) => item.parentId === SUBAGENT_CONTAINER_ID && !isTerminalStatus(item.status),
    );
    if (flying) {
      return;
    }
    /*
     * 锁挡住同一套工具刚读到「容器开着」却还没建下子项的那一段；条件字段再挡住
     * 锁外写入对父项本身的改派或状态变化。少任一层都有一条真实竞态能穿过去。
     */
    await work.apply([
      {
        kind: 'update',
        id: SUBAGENT_CONTAINER_ID,
        status: 'done',
        ifStatus: container.status,
        ifAssignee: container.assignee,
        ifLifecycleId: container.lifecycleId ?? null,
        ifAttempt: container.attempt ?? null,
      },
    ]);
  });
}

/** 沿 `retryOf` 往回数这条重发链已经有几环。**读结构化字段，不解析中文。** */
function retriesBefore(items: readonly WorkItem[], target: WorkItem): number {
  const index = new Map(items.map((item) => [item.id, item]));
  const seen = new Set<string>([target.id]);
  let count = 0;
  let cursor: WorkItem | undefined = target;
  while (cursor?.retryOf !== undefined) {
    const previous: WorkItem | undefined = index.get(cursor.retryOf);
    // 链断了或成了环（只可能来自被篡改的记录）就在这里停下，不死循环也不猜。
    if (previous === undefined || seen.has(previous.id)) {
      break;
    }
    seen.add(previous.id);
    count += 1;
    cursor = previous;
  }
  return count;
}

/**
 * 重发的前置判定。返回一句拒绝理由，或 `undefined` 表示可以重发。
 *
 * 三道闸门，各自挡的是**不同的错**，因此理由必须分开说：指错了对象、那件事还没
 * 失败、以及已经试到头了。合成一句"不能重发"的话，模型只会换个参数原地重试。
 */
interface RetryAttemptCheck {
  readonly attempt?: WorkItem | undefined;
  readonly problem?: string | undefined;
}

async function retryAttemptOf(work: WorkStore, targetId: string): Promise<RetryAttemptCheck> {
  const items = await work.load();
  const target = items.find((item) => item.id === targetId);
  if (target === undefined) {
    return {
      problem: `没有标识为 ${targetId} 的工作项；重发要指着上一次那条子代理记录，不是随便一个标识`,
    };
  }
  if (subagentParamsOf(target.assignee) === undefined) {
    return { problem: `工作项 ${targetId} 不是一条子代理记录，重发无从谈起` };
  }
  /*
   * **只重发 `subagent_start` 派出的那些**（挂在子代理容器下）。流程步骤等别处的专家项
   * 有自己的重来路径：重开后再推进，派发层会重新交给专家、照样过确认闸。在这里接手的话，
   * 新起的那条落进容器、原步骤被改成取消，流程那一层就少了一步。
   */
  if (target.parentId !== SUBAGENT_CONTAINER_ID) {
    return {
      problem:
        `工作项 ${targetId} 是流程里的一步，不能用 retry_of 重发；` +
        '用 work_update 带 reopen=true 重开它，再推进到进行中即会重新派给专家',
    };
  }
  if (!isTerminalStatus(target.status)) {
    // 出路只写真有的那件工具：没有中断子代理的工具，写了模型会去找。
    return {
      problem: `子代理 ${targetId} 还没收尾（当前 ${target.status}）；先用 subagent_wait 等它回来`,
    };
  }
  if (target.status === 'done') {
    return { problem: `子代理 ${targetId} 已经成功收尾，没有需要重发的东西` };
  }
  const already = retriesBefore(items, target);
  if (already >= MAX_SUBAGENT_RETRIES) {
    return {
      problem:
        `这件事已经重发过 ${already} 次（上限 ${MAX_SUBAGENT_RETRIES} 次），不再自动重发；` +
        '把各次失败的原因与你判断的症结说给用户听，由他决定下一步',
    };
  }
  return { attempt: target };
}

function sameRetryAttempt(left: WorkItem, right: WorkItem | undefined): boolean {
  return (
    right !== undefined &&
    left.status === right.status &&
    left.lifecycleId === right.lifecycleId &&
    left.attempt === right.attempt &&
    sameWorkAssignee(left.assignee, right.assignee)
  );
}

/**
 * 重发成功之后，把原项从 `failed` 改成 `cancelled` 并写清是谁接手的。
 *
 * **不保留失败状态**：一次已经被重发接手的失败留在树上，界面就会同时显示"办砸了"
 * 与"正在跑"，而这两句话说的是同一件事。真正办砸了的那一次记在**最后一环**上，
 * 一个字没少。
 *
 * 先 `reopen` 再改状态：终态出去的唯一通路就是重开（`work/tree.ts` 的不变量），
 * 两条操作走同一批提交，因此不存在"重开了但没改成取消"的中间态。
 *
 * 失败**不往上抛**：这一刻子代理已经在飞了，把一次收尾登记的失败变成整次派发的失败
 * 只会让模型以为没派出去，转头再派一个。如实写进回话，让它自己处置。
 */
async function supersedeRetried(
  work: WorkStore,
  attempt: WorkItem,
  newId: string,
): Promise<string | undefined> {
  const result = await work.apply([
    {
      kind: 'update',
      id: attempt.id,
      ifStatus: attempt.status,
      ifAssignee: attempt.assignee,
      ifLifecycleId: attempt.lifecycleId ?? null,
      ifAttempt: attempt.attempt ?? null,
    },
    { kind: 'reopen', id: attempt.id },
    {
      kind: 'update',
      id: attempt.id,
      status: 'cancelled',
      terminalReason: `已由子代理 ${newId} 重发接手`,
      ifStatus: 'pending',
      ifAssignee: attempt.assignee,
      ifLifecycleId: attempt.lifecycleId ?? null,
      ifAttempt: attempt.attempt ?? null,
    },
  ]);
  return result.ok ? undefined : `（原项 ${attempt.id} 没能改成已取消：${result.message}）`;
}

function failureOf(error: unknown): ToolResult {
  if (error instanceof SubagentError) {
    // 结构化的码写进正文：模型看得见的只有正文，而它正是要据此改道的人。
    return toolFailure('invalid-input', `${error.code}：${error.message}`);
  }
  /*
   * **专家解析的失败也走返回值通道**，与上面同规矩：这一类里最常见的
   * `expert-not-found` 自带可选项，而抛出去的话模型一个字都读不到——它看得见的只有正文。
   */
  if (error instanceof ExpertError) {
    return toolFailure('invalid-input', `${error.code}：${error.message}`);
  }
  throw error;
}

const EXPERTS_SCHEMA: ToolInputSchema = { properties: {}, required: [], type: 'object' };

/**
 * 「有谁可派」。
 *
 * ## 为什么这是一个工具，而不是提示词里的一段名单
 *
 * 名单曾经整份写在 `66-subagent.md` 的 `{{expertCatalog}}` 里，也就是**每一轮请求都发**
 * ——实测随仓那 35 位吐 7,762 字符，占整份系统提示词的四成以上，而绝大多数轮次一个
 * 专家都不派。判据是：**系统提示词里只留「不知道就会做错事」的策略，「有什么可用」
 * 一律改成按需检索。** 那一节留下的那句指针说得出有多少位、以及用哪个工具查。
 *
 * ## 为什么不复用 `subagent_start` 的报错
 *
 * 拼错名字那条路要先猜一个名字，而这里要答的是"不知道任何名字时怎么办"。
 *
 * **那条路本身已经修好了**（`resolveExpert` 提到建容器之前，可选项当场就在返回值里，
 * 树上也不再落一条从没跑起来的失败记录），但它仍然只是一条**确认**的路：前提是
 * 手里先有一个名字。发现要的是"不必先知道任何名字"，两件事不互相替代。
 */
function expertsTool(options: SubagentToolsOptions): Tool {
  return {
    description: '列出可派的专家：名字与各自的适用时机。expert 必须逐字照抄清单里的名字。',
    inputSchema: EXPERTS_SCHEMA,
    kind: 'read',
    name: 'subagent_experts',
    async execute(): Promise<ToolResult> {
      return { ok: true, output: await expertCatalogOf(options.experts) };
    },
  };
}

/**
 * 这位专家的**执行权限**在屏幕上叫什么。
 *
 * 名字取那张唯一的档位表（`topos-app` 的 `sandbox-labels.ts` 的 `SANDBOX_MODE_LABELS`：
 * 「只读」/「可写入工作区」/「完全访问」），字段名取表单上的「执行权限」。**本包依赖
 * 不到界面**，因此与 `plugin-automation` 的 `task-doc.ts`、`topos-cli` 的
 * `automation-format.ts` 同一条纪律：只能靠几处说同一个词对齐，改那张表时一起改这里。
 *
 * 括号里那半句说的是**能力**不是边界（`sandbox-labels.ts` 文件头的裁决）：它写得进
 * 工作区，不等于它只写得进工作区。
 */
const EXPERT_MODE_LABELS: Readonly<Record<string, string>> = {
  'read-only': '只读（不会改动任何文件）',
  'workspace-write': '可写入工作区（会新建或改动文件）',
  'danger-full-access': '完全访问（不受工作区边界约束）',
};

/**
 * 确认卡上那两格判断依据：这位专家是干什么的、它动不动得了文件。
 *
 * **缺席就说缺席，不替它编一个**。专家配置可以来自插件、来自用户目录、来自将来的
 * 专家市场（`expert/types.ts` 文件头），因此这两格都可能是空的——那时如实说「未提供」
 * 比补一句听着像事实的默认值好：后者会让用户以为自己看过了。
 */
function expertFactsOf(resolved: ResolvedExpert): string {
  const description = (resolved.description ?? '').trim();
  return (
    `专家简介：${description === '' ? '该专家未提供简介。' : description}\n` +
    `执行权限：${EXPERT_MODE_LABELS[resolved.mode] ?? '未声明'}`
  );
}

/**
 * 派发之前问用户的那一句。
 *
 * **问得足够具体**：专家名 + 它的简介与执行权限 + 任务说明**全文**。
 *
 * 截断任务说明等于让用户对着一段省略号点同意——而这一档要守的恰恰是那段文字本身：
 * `SubagentSpec.task` 是子代理唯一的输入（`types.ts`：它看不到父代理的历史），产出
 * 质量的方差几乎全部来自这里。而只报一个专家标识同样不构成信息：**「这位专家会不会
 * 往工作区写盘」就在同一次解析的返回值里**（`ResolvedExpert.mode`），不说等于让用户
 * 对着一个 slug 做授权判断。
 *
 * **`toolNames` 刻意不摆**：那是一串内部标识（`Read` / `Bash` / …），照抄给用户违反
 * `control/rules/user-facing-copy.md` 的第一条，而它要回答的那个问题（会不会动文件）已经由
 * 执行权限那一格答完了。
 *
 * ## 「暂不执行」排在第一位，这是安全属性不是排版
 *
 * 桌面那张选择卡（`topos-app` 的 `ComposerChoiceCard`）高亮项初值就是 `choices[0]`、
 * 卡片一出现即抢焦点、空草稿回车直接提交高亮项——**于是 `choices[0]` 就是"随手一个
 * 回车"的落点**。同意排第一的话，一次肌肉记忆的回车就把子代理派出去了，而命令行上
 * 同一个回车（空输入、无 `choiceId`）判的是拒绝：同一道闸在两个宿主上语义相反，
 * 相反的那一边还是危险的那一边。
 *
 * 本仓自己认这条规矩——`ComposerAnswer` 专门对 `permission` 请求 `preventDefault`
 * 掉 Enter，理由就是不许让肌肉记忆决定授权。这里选的是同向的另一种办法：**默认项
 * 落在拒绝上**。一个歧义的点头比明确的拒绝危险得多，而判错的代价只是模型多问一次。
 *
 * ## 为什么**不**带 `allowCustom`
 *
 * 这道题从前带着它，代价是命令行上一次实测的误判：终端的选择题渲染
 * （`topos-cli` 的 `render/prompt.tsx`）按 `allowCustom` 分岔——带它时选项标成 `[:1]`，
 * `1` 会掉进**自由文本**分支，于是「输入 1 回车」变成「不同意，理由是字符串 `1`」，
 * 而模型拿着一个数字去改写任务说明。同一个终端里 `skill_install` 那道闸不带它、
 * 提示是「按序号选择」——**同一件事两种按法**，用户得记住这一次该怎么按。
 *
 * 修法选的是"两道闸按法一致"，而不是"让自由文本分支认纯序号"：后者会改掉**所有**
 * 带 `allowCustom` 的题，而另一个消费者（`@topos/plugin-mcp` 的 elicitation）恰恰
 * 靠它收一个**可选数值字段**——用户想填数字 1，会被吞成「不提供此项」，一个他明明
 * 给过的值就此静默消失。
 *
 * 代价如实记：**命令行上这道题不再收自由文本**，用户要说"哪里不对"得选「暂不执行」
 * 之后在下一轮说。桌面那一侧一个字没变——`ComposerChoiceCard` 的「其他补充」输入框
 * 根本不读 `allowCustom`，自由文本那条路在那边照旧通着。
 *
 * ## 末句为什么是「随后在下一条消息中说明」，不是「并说明」
 *
 * 「选一个选项**并且**同时给理由」在**两个宿主上都做不到**，实测过：
 *
 *  - **命令行**：去掉 `allowCustom` 之后走 `choiceAnswer` 那一支，而
 *    `render/prompt.tsx` 里那行草稿框的渲染条件是
 *    `choices.length > 0 && !allowCustom && !multiple` → 整块不渲染。用户读到"并说明"，
 *    屏幕上根本没有能写字的地方；
 *  - **桌面**：`ComposerChoiceCard` 点选项时 `onClick` 直接 `pick(choice)` **当场提交**，
 *    草稿一并丢弃；回车走的 `submit` 是 `draft !== '' ? text : pick(active)` 的**二选一**。
 *
 * 因此那句话只能指向**下一轮**——两端都成立，且不把用户导向一个按不出来的动作。
 *
 * **自由文本本身仍旧视为不同意 + 理由**（桌面「只写字不选项」那条路，`dispatchRefusal`
 * 的 `reason` 分支是活代码）：不做成"用户直接改写任务说明"，是因为那会让模型的上下文
 * 与实际派出去的任务不一致，它对回来那份报告的解读就建在一个错误前提上。
 *
 * **别把上面那段读成"自由文本也没了"。** 桌面上那条更快的路仍在——在「其他补充」里
 * 写完直接提交，一次就把不同意与理由一起给了，不必等下一轮。它**只是不写进题面**：
 * 题面是两个宿主共用的同一句话，而命令行上那个输入框确实不渲染，写进去就等于对一半
 * 用户说了句做不到的话。代价如实记——桌面用户因此被引向慢的那条，`reason` 分支
 * **活着但不再被告知**。要收掉这一格，得让协议区分"自由文本是值"与"自由文本是补充
 * 说明"，那时题面才谈得上按宿主分岔。
 */
function confirmRequest(expert: string, task: string, resolved: ResolvedExpert): InputRequest {
  return {
    type: 'input',
    prompt:
      `即将委派专家「${expert}」执行以下任务。\n` +
      `${expertFactsOf(resolved)}\n\n` +
      '任务说明是子代理唯一的输入——它读不到本次会话的历史，' +
      '执行结果完全取决于这段说明是否完整。\n\n' +
      `${task}\n\n` +
      '确认无误请选择「开始执行」；需要调整请选择「暂不执行」，' +
      '随后在下一条消息中说明需要修改的地方，该内容会作为改写任务说明的依据。',
    /*
     * **拒绝在前、同意在后。** 顺序即默认项，理由见上。换回去的后果在
     * `subagent-dispatch-confirm.test.ts` 与 `topos-app` 那条回车用例上各红一次。
     *
     * **没有 `allowCustom`**，理由见上：带上它，命令行的「输入 1 回车」会被判成
     * 「不同意，理由是 `1`」。
     */
    choices: [
      { id: SUBAGENT_DISPATCH_CHOICES.no, label: '暂不执行' },
      { id: SUBAGENT_DISPATCH_CHOICES.yes, label: '开始执行' },
    ],
  };
}

/**
 * 用户写的那句话。**只有他一个选项都没选时才算理由**。
 *
 * 选中一个选项时两端递回来的 `value` 都是那个选项的**标签**（桌面 `ComposerChoiceCard`
 * 的 `choice.label`、命令行 `choiceAnswer` 同形），把它当理由抄给模型，模型会读到一句
 * 「暂不执行」并据此改写任务说明——那不是理由，是它自己刚才看到的按钮名。
 *
 * **`choiceIds` 一并守住**：`InputResponder` 的返回形状里还有这一格（多选时用），而
 * 那时 `value` 是**若干个标签拼起来的一串**（`ComposerChoiceCard` 的 `join('、')`）。
 * 本工具问出去的那道题不带 `multiple`，两端今天都产不出这个形状——所以这不是活 bug，
 * 是一个缺口：多认一个字段的代价是一行，而漏掉它的现象是模型读到一串按钮名。
 */
function reasonOfAnswer(answer: {
  readonly outcome: string;
  readonly value?: string | undefined;
  readonly choiceId?: string | undefined;
  readonly choiceIds?: readonly string[] | undefined;
}): string {
  const picked = answer.choiceId !== undefined || (answer.choiceIds ?? []).length > 0;
  if (answer.outcome !== 'answered' || picked) {
    return '';
  }
  return (answer.value ?? '').trim();
}

/**
 * 这一次派发要不要问、问完之后拦不拦。返回 `undefined` 表示可以派，否则是用户写的理由（可为空串）。
 *
 * ## 三条判定，各自答的不是同一个问题
 *
 *  1. **没有 `ask`** → 这一档确认在本次部署里不存在，照常派（见 `SubagentToolsOptions.ask`）；
 *  2. **`unavailable`** → **没有可用的应答通道**，与上一条是同一件事，只是发现得晚一步。
 *     协议 `requests.ts` 上写着这条：`unavailable` 不是"用户拒绝"，把两者混同等于让
 *     无人值守环境永远表现得像被人否决。落到本仓就是命令行的非交互模式
 *     （`commands/drive.ts` 里 `onPrompt` 缺席那条分支恰好回 `unavailable`）——
 *     判成否决的话，`topos run` 的每一次派发都会失败，而没有任何一处说得出为什么；
 *  3. **其余一切**（取消、选了「暂不执行」、答了却没给选项）→ **一律按没同意办**。
 *     一个歧义的点头比明确的拒绝危险得多，而这里判错的代价只是模型多改一次任务说明。
 *
 * **码是 `command-failed`，因而计入失败预算。** 这正是"不要换个说法重试"那句话的执行层
 * 落点：不计预算的话，模型可以对着同一段任务说明反复弹窗，而用户每拒绝一次都换来
 * 下一次打扰（与 `skill_install` 逐字同一条）。
 */
export async function dispatchRefusalReason(
  options: Pick<SubagentToolsOptions, 'ask' | 'signal'>,
  expert: string,
  task: string,
  resolved: ResolvedExpert,
): Promise<string | undefined> {
  const ask = options.ask;
  if (ask === undefined) {
    return undefined;
  }
  const answer = await ask(confirmRequest(expert, task, resolved), { signal: options.signal });
  if (answer.outcome === 'unavailable') {
    return undefined;
  }
  if (answer.outcome === 'answered' && answer.choiceId === SUBAGENT_DISPATCH_CHOICES.yes) {
    return undefined;
  }
  return reasonOfAnswer(answer);
}

/** `subagent_start` 那一侧的确认闸：把 {@link dispatchRefusalReason} 的结论落成工具回执。 */
async function dispatchRefusal(
  options: SubagentToolsOptions,
  expert: string,
  task: string,
  resolved: ResolvedExpert,
): Promise<ToolResult | undefined> {
  const reason = await dispatchRefusalReason(options, expert, task, resolved);
  if (reason === undefined) {
    return undefined;
  }
  // 回执只写发生了什么与下一步调什么；「不要换个说法重发」那条规则在 `67-subagent-ask.md` 里。
  return toolFailure(
    'command-failed',
    reason === ''
      ? '用户没有同意派出这个子代理，也没有说明要改什么。把你打算交给它的任务说明讲给用户听，问清楚哪里不对。'
      : `用户没有同意派出这个子代理。用户的说明：${reason}\n按这句话改写任务说明后再决定是否重派。`,
  );
}

/**
 * `subagent_start` 的描述。**确认闸那半句只在真有 `ask` 时追加**：对一个没人会来确认的
 * 部署说「用户会当场确认」，模型会等一个不会来的人。判据与 `dispatchRefusal` 读同一个字段。
 */
function startDescription(options: SubagentToolsOptions): string {
  const base =
    '起一个子代理去做一件用一段任务说明就能讲清的事。它看不到你的上下文，task 是它唯一的输入。';
  return options.ask === undefined ? base : `${base}派发前用户会当场确认；不同意时本次调用失败。`;
}

function startTool(options: SubagentToolsOptions): Tool {
  return {
    description: startDescription(options),
    inputSchema: START_SCHEMA,
    kind: 'other',
    name: SUBAGENT_START_TOOL,
    async execute(input: unknown): Promise<ToolResult> {
      const expert = stringField(input, 'expert');
      const task = stringField(input, 'task');
      if (expert === undefined || expert === '' || task === undefined || task === '') {
        return toolFailure('invalid-input', 'expert 与 task 都必须是非空字符串。');
      }
      const rawRetry = stringField(input, SUBAGENT_RETRY_OF_FIELD);
      const retryOf = rawRetry === undefined || rawRetry === '' ? undefined : rawRetry;

      try {
        /*
         * **专家名先解析，再谈别的。** 这是本工具里唯一一处"看似可以推迟、实际不能推迟"
         * 的判定：推迟一步，模型拿到的就是一条 `ok:true`，而它从来没被派出去过
         * （理由与代价见 `SubagentToolsOptions.resolveExpert`）。
         *
         * 排在重发判定之前：拼错名字是这两者里更常见、也更早就该拦下的那一个，
         * 而两条路都要求"一条工作项都不落"，谁先谁后不影响那个后置条件。
         */
        /*
         * **返回值要用**：`ResolvedExpert` 带着简介与执行权限，而下面那次确认正要把
         * 这两样摆给用户看。丢掉它等于让用户对着一个内部标识做授权判断，而它就在
         * 手边、**不多一次 IO**（同一个按名缓存的解析器，见 `resolveExpert` 的说明）。
         */
        const resolved = await options.resolveExpert(expert);
        // **判在建容器之前**：指错了标识或者已经试到头时，一条容器项都不该被建出来。
        const retryCheck =
          retryOf === undefined ? undefined : await retryAttemptOf(options.work, retryOf);
        if (retryCheck?.problem !== undefined) {
          return toolFailure('invalid-input', retryCheck.problem);
        }
        const expectedAttempt = retryCheck?.attempt;
        /*
         * **问用户排在这里**：所有入参都已经校验干净（专家名解析得过、重发指的是一条
         * 真的失败记录），而**一件东西都还没建**。
         *
         * 排在前面的话就是"参数都还没对就去打扰用户"，那是在训练他闭着眼点同意
         * （`skill_install` 文件头写着同一条纪律）；排在后面的话，一次被否决的派发
         * 会在树上留下容器项——与"未知专家名当场失败"那条要守的后置条件正好相反。
         */
        const refused = await dispatchRefusal(options, expert, task, resolved);
        if (refused !== undefined) {
          return refused;
        }
        const approvedAttempt = expectedAttempt;
        return await withContainerLock(options.work, async () => {
          if (retryOf !== undefined && approvedAttempt !== undefined) {
            // 用户确认可能停很久；回来后必须重读，不能拿弹窗之前的旧结论启动新执行。
            const current = await retryAttemptOf(options.work, retryOf);
            if (!sameRetryAttempt(approvedAttempt, current.attempt)) {
              return toolFailure(
                'invalid-input',
                current.problem ?? `子代理 ${retryOf} 的权威状态已变化，本次重发未启动`,
              );
            }
          }
          const blocked = await ensureContainer(options.work);
          if (blocked !== undefined) {
            return toolFailure('invalid-input', blocked);
          }
          const id = options.newId();
          options.dispatched?.(id, options.callIdOf?.(input));
          const running = await options.registry.start({
            id,
            expert,
            task,
            parentId: SUBAGENT_CONTAINER_ID,
            ...(retryOf === undefined ? {} : { retryOf }),
          });
          // 先起人再改原项：起不来时原项那条失败必须原样留着，那是唯一还成立的事实。
          const note =
            approvedAttempt === undefined
              ? undefined
              : await supersedeRetried(options.work, approvedAttempt, running.id);
          return {
            ok: true,
            output:
              `已起子代理 #${running.id}（专家 ${running.expert}）。` +
              `${
                retryOf === undefined
                  ? ''
                  : `这是 ${retryOf} 的重发，原项已改为已取消并注明由它接手。${note ?? ''}`
              }` +
              '报告完成后会出现在你的上下文里；没有别的事可做时调用 subagent_wait。',
          };
        });
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

/**
 * 点名等的那个标识**存不存在**。返回一句拒绝理由，或 `undefined` 表示可以等。
 *
 * ## 为什么这一条必须判
 *
 * `waitFor` 按 `ids.includes(id)` 过滤在飞的那批，打错标识过出来的是空集，于是等待
 * 当场返回、工具报「没有在飞的子代理」——而真正派出去的那一位还在跑。这是与
 * `subagent_start` 拼错专家名**同一族**的假成功：模型问的是 A，得到的是关于 B 的
 * 一句真话，而它读到那句话的合理动作正是收尾。这一轮于是在专家说话之前结束。
 *
 * **判据落在账本上，不落在"本进程还握着谁"上**：后者只答得出"在不在飞"，而
 * 「它已经回来了」与「根本没有这个人」是两件事——合成一句，模型会对着一个其实已经
 * 收尾的子代理反复改标识。
 */
async function unknownIdProblem(
  registry: SubagentRegistry,
  id: string,
): Promise<string | undefined> {
  if ((await registry.descendants()).some((record) => record.id === id)) {
    return undefined;
  }
  const flying = registry.list().map((one) => one.id);
  return (
    `没有标识为 ${id} 的子代理。` +
    `${flying.length === 0 ? '当前也没有任何子代理在飞。' : `当前在飞的是：${flying.join('、')}。`}` +
    '点名要用 subagent_start 返回的那个标识；不点名就是等当前在飞的全部。'
  );
}

/**
 * 等在飞的子代理回来。
 *
 * **不返回报告正文**：正文只走「收件箱 → 下一步步首」那一条路
 * （`composition/subagent-suite.ts` 顶部那条纪律）。两条路都送正文的话，
 * 模型会收到两份一模一样的结论，而它没有办法分辨那是一件事还是两件事。
 */
function waitTool(options: SubagentToolsOptions): Tool {
  return {
    description: '等派出去的子代理回来。它们的结论在下一步开头进入你的上下文。',
    inputSchema: WAIT_SCHEMA,
    kind: 'other',
    name: 'subagent_wait',
    async execute(input: unknown): Promise<ToolResult> {
      const raw = stringField(input, 'id');
      const id = raw === undefined || raw === '' ? undefined : raw;
      try {
        // **点名之前先确认那个人存在**，理由见 `unknownIdProblem`。
        const unknown = id === undefined ? undefined : await unknownIdProblem(options.registry, id);
        if (unknown !== undefined) {
          return toolFailure('invalid-input', unknown);
        }
        const waited = await options.registry.waitFor(id === undefined ? undefined : [id]);
        if (waited.length === 0) {
          return { ok: true, output: '没有在飞的子代理。' };
        }
        return {
          ok: true,
          output:
            `${String(waited.length)} 个子代理已收尾（${waited.join('、')}）。` +
            '它们的结论在下一步开头给你。',
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

export function createSubagentTools(options: SubagentToolsOptions): readonly Tool[] {
  return [startTool(options), waitTool(options), expertsTool(options)];
}
