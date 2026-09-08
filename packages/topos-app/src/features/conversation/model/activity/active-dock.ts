/**
 * 活动面板的数据层。
 *
 * ## 数据源换了：工作项树，不是渲染流
 *
 * 这份文件从前的头一句话是「内容一律从当前会话的 `TranscriptState.rows` 现算」
 * （`topos-active-dock` D1）。那条裁决**连同它的成本自白一起被
 * `topos-team-activity` D5 取代**：
 *
 * > 代价：面板只显示转录里有行的东西。**这不是缺陷——面板是导航器**。
 *
 * 那句豁免**以「面板只做导航」为条件**。面板一旦开始断言事实（进度的分母、依赖的
 * 边），「只显示有行的东西」就从无害代价变成正确性缺陷：`transcript-work.ts` 的
 * `resetRows` 明写「没见过的项不建行」，于是拿 `rows` 算 n/m 会**分母缺项**、画依赖
 * 会**悬空边**——而长运行与跨会话正是这块面板存在的全部理由。
 *
 * 所以现在是**两个来源，各答各的一半**：
 *
 *  - `LiveState.workTrees[sessionId]`（`work-tree.ts`）是**工作项的全集**：进度的
 *    分母、依赖的两端、以及那些这条会话一行都没建过的项，只有它说得出。
 *  - `TranscriptState.rows` 仍然要：`workflow` 那一档根本不是工作项，而工作项的
 *    **身份**（成员名、专家名）刻意没有上线（D5 裁决①：`publish.ts:32` 把 `params`
 *    丢掉），只有转录行手里有。
 *
 * 两者按**工作项标识**对齐，一项只出一行。三类行的标识里都嵌着工作项标识
 * （见 `workIdOfRow`），这不是巧合——它们本来就是同一件事的两个投影。
 *
 * ## 仍然成立的那两条
 *
 *  1. **纯派生、只读**：这里不新起 store、不另订阅一遍帧。切会话换一份入参，
 *     面板自然跟着换。
 *  2. **身份与措辞一处产出**：`processIdentityOf` / `processTitle` / `processState`
 *     与转录卡同源，面板不新造任何一个词。
 */
import { workItemIdOfRow } from '@/features/conversation/model/transcript/transcript-member.js';
import {
  type GuiRow,
  type GuiRowKind,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { processTitle } from '@/shared/lib/agent-identity.js';
import {
  ASSIGNEE_LABELS,
  PROCESS_KIND_LABELS,
  isDoneStatus,
  processState,
} from '@/shared/lib/process-names.js';
import type { WorkItemView } from '@topos/core/protocol';

/**
 * 会被面板收录的四类。**没有 `team` 这一档**——`TeamBoard` 是转录把连着的 member 行
 * 分组出来的一张卡（`transcript-groups.ts`），不是第五种行。
 */
type ActiveDockKind = 'task' | 'subagent' | 'member' | 'workflow';

/**
 * 依赖在面板上的那一格。**声明与运行时事实各取各的一半**（`topos-team-activity` D2）：
 *
 *  - `count` 取自 `dependsOn`（声明：按设计要等哪几项），它区分「单前置连线」与
 *    「多前置汇合」；一条没有 `dependsOn` 的老项退到 `blocked.ref`，那时 `count` 是 1。
 *  - `waitingFor` 取自 `blocked.ref`（运行时：此刻卡在谁身上），没有它才退到声明里
 *    第一个还没 `done` 的。
 *
 * **`waitingFor` 是标题不是标识**：工作项标识按协议是不透明串，摆给用户看就是这个
 * 仓库已经修过两次的那个毛病本身。解析不到标题时**不写这个键**——宁可少说一句，
 * 不可把一串给模型看的字符抛上屏。
 */
export interface DockDepends {
  /** 声明的前置总数。1 = 单前置连线，≥2 = 多前置汇合。 */
  readonly count: number;
  /**
   * 此刻还欠着几条。**判据与运行时逐字同一套**（`satisfiedOnWire`）：`done` 或被豁免
   * 才算满足，**解析不到的前置算未满足**（D1：fail closed）。
   *
   * 运行时说它卡着（`blocked.ref`）而本端手里那份树看不出欠谁时，这里仍是 1——
   * 见 `dependsOf` 里那段「两帧之间」。因此它**不恒等于 `count` 减去已满足的条数**。
   */
  readonly pending: number;
  /** 此刻在等的那一项的标题。 */
  readonly waitingFor?: string | undefined;
}

/**
 * **全局进度**：整棵树 `done` / 全部，**不分人**。
 *
 * 「每位成员各自的 n/m」做不出来，而**不做**比做一个近似值对（D5 裁决①～③）：线上
 * 每一条成员项的 `assignee` 都是同一个常量 `topos.team.member`，成员名在 `params` 里
 * 而协议明写把 `params` 丢掉——那不是疏忽，是 `WorkItemView` 文档头「刻意不上线的
 * 三类」里逐字写下的第三类。拿一个恒等于同一个值的字段冒充分组键，得到的是一格看起来
 * 有意义、实际恒为「全体」的数字。
 *
 * 全局进度答的是「这件事还剩多少」——那正是用户盯着面板要知道的；「谁干了几件」是
 * 绩效视角，不是进度视角。
 *
 * **判据是 `done` 而不是「终态」**，与 `gates.ts` 的必经项、与 `dependsOn` 的就绪判据
 * 逐字同一套：一条 `failed` 的项没有完成，把它记进分子等于在进度条上撒谎。
 */
export interface DockProgress {
  readonly done: number;
  readonly total: number;
}

/** 面板一屏要的全部：一列条目 + 一个全局进度。 */
export interface DockView {
  readonly items: readonly DockItem[];
  readonly progress: DockProgress;
}

/**
 * 面板一行需要的东西。**仍然不含卡片正文**——黑板留言的正文、工作项的 `detail`、
 * 成员的收场原因、产物，一律只在转录里（D6：面板只放「不翻页就得知道」的东西）。
 */
export interface DockItem {
  /** 转录行标识。用来在 DOM 里查这一行自己的锚点（`data-dock-target`）。 */
  readonly rowId: string;
  readonly kind: ActiveDockKind;
  /** 标题复用 `processTitle`（`agent-identity.ts`），一个字都不新造。 */
  readonly title: string;
  /**
   * 状态词复用 `processState`（`process-names.ts`）。`status` 缺席时不摆这一格——
   * 那一刻本来就没有状态可说。
   */
  readonly statusLabel?: string | undefined;
  /**
   * 原样带上状态枚举。**给面板算那枚状态徽章的色调用**（`taskToneOf`），不上屏。
   *
   * 与 `statusLabel` 分开而不是让面板从中文词反查：那等于在界面层新建一张
   * 「中文词 → 色调」的表，而 `processState` 一改措辞它就静默错位。
   */
  readonly status?: string | undefined;
  /**
   * 这一条**是哪一类**。四类卡片共用的那一格，位置在四类之间恒定。
   *
   * 与 `assignee` 那枚徽章是两个问题：类别答「这是什么」，执行者答「谁在干」。
   * 两者偶尔说同一句话（成员项的执行者就是「团队成员」），去重由面板做
   * （`ActiveDock.tsx`），派生层只管把两格都算出来。
   */
  readonly kindLabel: string;
  /**
   * 原样带上协议的执行者分类（`self` / `job` / `topos.subagent` / `topos.team.member`
   * / `user`）。派生层只负责不把它弄丢；该不该标、标成哪句话由面板自己判断
   * （`process-names.ts` 的 `assigneeLabelOf`）。
   */
  readonly assignee?: string | undefined;
  /**
   * 原样透传 `GuiRow.name` / `GuiRow.expert`。**面板不显示这两个字段**，只喂给
   * `agent-identity.ts` 的 `processIdentityOf` 去算图标与色调——转录卡片对同一行
   * 用的是同一个函数、同一份输入，面板因此拿到与卡片一致的身份。
   *
   * 此前 `DockItem` 刻意不带这两个字段，面板按 `kind` 取一档固定身份（一个 `kind`
   * 一种颜色）。后果是同一位「调研员」子代理在卡片上是按专家算出的颜色，在面板上是
   * 按 `kind` 固定的另一种颜色；两位不同的团队成员在卡片上各有各的颜色，在面板上
   * 却挤成同一种——面板与卡片对同一行给出了两份身份（review 实测过）。
   */
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
  /**
   * 这一行在树上是哪一项。**不上屏**（不透明串），只用于对齐两个来源。
   * `workflow` 那一档没有——它不是工作项。
   */
  readonly workId?: string | undefined;
  /** 依赖那一格。前置全部满足、运行时也不再说它卡着时不写，见 `dependsOf`。 */
  readonly depends?: DockDepends | undefined;
}

/**
 * 四类各自的**类别词**。卡片上那一格「这是什么」。
 *
 * **一个字都不新造**：三档逐字取自已有的两张表，`task` 那一档取自
 * `rules/user-facing-copy.md` 术语表里 `work` 的正式名称（「工作项」）。
 *
 *  - `subagent` / `workflow` = `PROCESS_KIND_LABELS` 的同名档（转录里认不出名字时
 *    的退路用的也是这两个词）；
 *  - `member` = `ASSIGNEE_LABELS['topos.team.member']`，**不是** `PROCESS_KIND_LABELS`
 *    的「成员」。理由是这一格与执行者那枚徽章要能**逐字比对去重**：一条成员项的
 *    执行者恒为「团队成员」，两格若一个写「成员」一个写「团队成员」，去重比不出来，
 *    用户会在同一张卡上读到两遍同一件事。
 *
 * 取值用下标而不是 `.member` 这种点号，是因为那两张表按协议是开放的
 * `Record<string, string>`；`?? ` 后面那一份是 `noUncheckedIndexedAccess` 要的兜底，
 * 与被取的那一档逐字相同——**这两处对不上时，`test/active-dock-kind-labels.test.ts`
 * 当场红**，不靠人记得同步。
 */
const DOCK_KIND_LABELS: Readonly<Record<ActiveDockKind, string>> = {
  task: '工作项',
  subagent: PROCESS_KIND_LABELS['subagent'] ?? '子代理',
  member: ASSIGNEE_LABELS['topos.team.member'] ?? '团队成员',
  workflow: PROCESS_KIND_LABELS['workflow'] ?? '流程',
};

const ACTIVE_DOCK_KINDS: ReadonlySet<GuiRowKind> = new Set<GuiRowKind>([
  'task',
  'subagent',
  'member',
  'workflow',
]);

function isActiveDockRow(row: GuiRow): row is GuiRow & { kind: ActiveDockKind } {
  return ACTIVE_DOCK_KINDS.has(row.kind);
}

/**
 * 树上一项归哪一类卡片。**判据是 `assignee`，那是线上唯一说得出「谁在干」的字段。**
 *
 * **两套键，与 `process-names.ts` 的 `ASSIGNEE_LABELS` 同一条理由**：运行时把这两支
 * 执行者改成了带命名空间的信封，线上取的是派发键；而改造之前落盘的项重放出来仍是
 * 裸值。少了裸值那一半，老项会从「团队成员」掉回「任务」这一档，而两处都不报错。
 */
const ASSIGNEE_KINDS: Readonly<Record<string, ActiveDockKind>> = {
  'topos.team.member': 'member',
  member: 'member',
  'topos.subagent': 'subagent',
  subagent: 'subagent',
};

function kindOfAssignee(assignee: string): ActiveDockKind {
  return ASSIGNEE_KINDS[assignee] ?? 'task';
}

/**
 * 一条转录行说的是树上哪一项。**三类行的标识里都嵌着工作项标识**，因为它们本来就是
 * 同一件事的两个投影：
 *
 *  - `task-<workId>`（`transcript-work.ts`）；
 *  - `member::<成员名>::<workId>`（`transcript-member.ts`，拆法由那份文件自己出，
 *    在这里再拆一次字符串，两处迟早对不上）；
 *  - `subagent-<workId>`——子代理的工作项标识**就是它自己的标识**
 *    （`plugin-subagent/registry.ts` 的 `item.id = spec.id`，而
 *    `suite.ts` 发的 `subagent.started` 用的是同一个 `spec.id`）。
 *
 * `workflow` 不是工作项，回 `undefined`。
 */
export function workIdOfRow(row: GuiRow): string | undefined {
  if (row.kind === 'task') {
    return row.id.startsWith('task-') ? row.id.slice('task-'.length) : undefined;
  }
  if (row.kind === 'member') {
    return workItemIdOfRow(row.id);
  }
  if (row.kind === 'subagent') {
    return row.id.startsWith('subagent-') ? row.id.slice('subagent-'.length) : undefined;
  }
  return undefined;
}

/**
 * `blocked.ref` **只有在 `kind` 是等依赖那一档时才是工作项标识**。
 *
 * 线上那个字段是四档受阻共用的一格「可定位的标识」（`publish.ts` 的 `blockedViewOf`
 * 把它拍平成 `{kind, ref}`）：等人是 `requestId`、等审批是 `approvalId`、等配额是资源名，
 * **只有等依赖那一档是 `workId`**。不判 `kind` 就拿它当前置，一条正等着用户批准的项会在
 * 面板上被写成「等待 1 项任务完成」——一句自信的假话，而且它指的那个标识在树上永远解析
 * 不到，于是连"等谁"都说不出。D3 那句「`kind` 答为什么受阻、`ref` 答等谁，是两个问题」
 * 就是这个意思。
 */
const DEPENDENCY_BLOCK_KIND = 'awaiting-dependency';

/**
 * 被豁免的那条约束叫什么。**与 `DEPENDENCY_BLOCK_KIND` 是同一个字面量、两个键空间**
 * （`WorkBlockedView.kind` 是受阻类别，`WorkWaiverView.constraint` 是可豁免约束），
 * 因此各写各的：合成一个常量，哪天两张表里有一张改了名，另一处会静默跟着错。
 */
const DEPENDENCY_WAIVED_CONSTRAINT = 'awaiting-dependency';

function dependencyRefOf(item: WorkItemView): string | undefined {
  return item.blocked?.kind === DEPENDENCY_BLOCK_KIND ? item.blocked.ref : undefined;
}

/**
 * 一个前置**算不算数了**。**判据与运行时逐字同一套**（`plugin-work/src/depends.ts` 的
 * `satisfied`）：`done`，**或**这一项身上有一条针对 `awaiting-dependency` 的豁免。
 *
 * 只认 `done` 是一次真实的分叉：一条被豁免的前置，运行时那边已经把活派出去了
 * （`readyOf` 判就绪），面板同时还在说「还在等」——**同一个仓库里两条同类判据给出两个
 * 答案**，而用户没有第三处能问出哪个是真的。豁免存在的全部意义就是「这一条不再挡人」，
 * 面板认不出它，等于把那次决定从界面上抹掉。
 *
 * 这一条算得出来，靠的是 `waivers` 已经上线（协议次版本 10）且豁免的约束名跟着上线——
 * 协议头那句「连『解除的是哪一条』都没有，留痕就退化成一个感叹号」正是为这种读法留的。
 *
 * 解析不到的前置一律**判未满足**（fail closed，D1），与运行时同向。
 */
function satisfiedOnWire(dep: WorkItemView | undefined): boolean {
  if (dep === undefined) {
    return false;
  }
  return (
    dep.status === 'done' ||
    (dep.waivers ?? []).some((waiver) => waiver.constraint === DEPENDENCY_WAIVED_CONSTRAINT)
  );
}

/**
 * 依赖那一格算不算得出来。**前置全部满足、且运行时也不再说它卡着时回 `undefined`**：
 * 面板答的是「现在该做什么」，一条已经满足的依赖不改变任何下一步；「当初依赖过谁」
 * 是历史，归转录（D6）。
 *
 * **两个来源都要看，缺一个这一格就会整格闪掉**。声明与运行时事实是**两帧到达的两句话**
 * （D2），中间必然有一段两者不一致的窗口：前置都已 `done`、而这一项的 `blocked` 还没来得及
 * 解除的那两帧之间，只看声明会算出「一条都不欠」，于是整格消失、下一帧又冒出来——用户看到
 * 的是依赖那一行在闪。因此欠着的条数取**两个来源里更大的那个**：运行时指名道姓说「此刻卡在
 * 谁身上」，那就至少还欠一条，哪怕本端手里那份树还没看出是哪一条。
 *
 * 反过来放宽（`pending` 允许为 0 但仍出这一格）不行：那会让界面说出「需先完成 0 项前置
 * 工作项」——一句没有信息量、且第一次看到的人读不懂的话。
 */
function dependsOf(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
): DockDepends | undefined {
  const declared = item.dependsOn ?? [];
  const ref = dependencyRefOf(item);
  const unmet = declared.filter((id) => !satisfiedOnWire(byId.get(id)));
  // 没有声明的老项退到 `blocked.ref`——零期已经把它投影到界面，那是它唯一说得出的一条边。
  const byRef = ref === undefined ? 0 : 1;
  const count = declared.length > 0 ? declared.length : byRef;
  const pending = Math.max(unmet.length, byRef);
  if (pending === 0) {
    return undefined;
  }
  const waitingId = ref ?? unmet[0];
  const title = waitingId === undefined ? undefined : byId.get(waitingId)?.title;
  return {
    count,
    pending,
    ...(title === undefined || title === '' ? {} : { waitingFor: title }),
  };
}

function statusFields(status: string | undefined): { status?: string; statusLabel?: string } {
  return status === undefined ? {} : { status, statusLabel: processState(status) };
}

/** 有转录行的那一档：身份与标题走行（与卡片同源），事实走树。 */
function dockItemOfRow(
  row: GuiRow & { kind: ActiveDockKind },
  item: WorkItemView | undefined,
  byId: ReadonlyMap<string, WorkItemView>,
): DockItem {
  const depends = item === undefined ? undefined : dependsOf(item, byId);
  // **树是此刻的事实，转录行是这条会话见过的那一份**：两者都在时以树为准。
  const assignee = item?.assignee ?? row.assignee;
  return {
    rowId: row.id,
    kind: row.kind,
    kindLabel: DOCK_KIND_LABELS[row.kind],
    title: processTitle(row),
    ...statusFields(item?.status ?? row.status),
    ...(assignee === undefined ? {} : { assignee }),
    ...(row.name === undefined ? {} : { name: row.name }),
    ...(row.expert === undefined ? {} : { expert: row.expert }),
    ...(item === undefined ? {} : { workId: item.id }),
    ...(depends === undefined ? {} : { depends }),
  };
}

/**
 * 树上有、这条会话一行都没建过的那一档（跨会话 / 长运行）。**这一档正是换数据源的
 * 全部理由**，它此前在面板上根本不存在。
 *
 * 两处降级如实说：
 *
 *  - **锚点多半找不到。** `rowId` 按 `task-<workId>` 拼——那是转录里工作项行的形状。
 *    这条会话没建过这一行，点它会落到降级链第③档（一条看得见的提示），而**那正是
 *    诚实的结果**：这一项确实不在这条对话里，滚到一个不存在的位置才是错的。
 *  - **成员 / 子代理那两档没有名字。** 成员名与专家名刻意没上线（D5 裁决①），
 *    `processIdentityOf` 因此落到兜底身份。标题这里**直接取工作项自己的 `title`**
 *    而不过 `processTitle`：那个函数对 `member` 一档只认成员名，拿它会得到一句
 *    「成员」——而工作项标题恰恰是这一刻唯一说得出「这是件什么活」的东西。
 */
function dockItemOfWork(item: WorkItemView, byId: ReadonlyMap<string, WorkItemView>): DockItem {
  const depends = dependsOf(item, byId);
  const kind = kindOfAssignee(item.assignee);
  return {
    rowId: `task-${item.id}`,
    kind,
    kindLabel: DOCK_KIND_LABELS[kind],
    title: item.title,
    ...statusFields(item.status),
    assignee: item.assignee,
    workId: item.id,
    ...(depends === undefined ? {} : { depends }),
  };
}

/** 见 `DockProgress`：`done` / 全部，不分人，判据是 `done` 而不是终态。 */
function progressOf(tree: readonly WorkItemView[]): DockProgress {
  return { done: tree.filter((item) => item.status === 'done').length, total: tree.length };
}

/**
 * 面板的全部内容。**纯函数**：同一份入参永远算出同一份结果。
 *
 * 顺序：**这条会话见过的按转录里出现的顺序在前，没见过的接在后面按树的顺序**。
 * 前半段与换数据源之前逐字不变（用户熟悉的那个顺序不该因为一次内部改动而重排），
 * 后半段是新增的那一类，它们本来就没有「在这段对话里的位置」可言。
 */
/**
 * 这一条带不带**身份**（成员名 / 专家名）。
 *
 * 同一个工作项被两行指着时，留下的必须是带身份的那一条：面板的图标与色调由
 * `processIdentityOf` 按成员名与专家名算出来（与转录卡同源），而任务行手里没有这两样。
 * 留错了那一条，面板上那位成员会退化成一个无名工作项。
 */
function carriesIdentity(item: DockItem): boolean {
  return item.kind === 'member' || item.kind === 'subagent';
}

export function activeDockViewOf(rows: readonly GuiRow[], tree: readonly WorkItemView[]): DockView {
  tree = tree.filter(
    (item) => !(item.id.startsWith('external-agents-') && item.assignee === 'self'),
  );
  rows = rows.filter((row) => !row.id.startsWith('task-external-agents-'));
  const byId = new Map(tree.map((item) => [item.id, item]));
  const covered = new Set<string>();
  const items: DockItem[] = [];
  /**
   * 这个工作项已经在 `items` 的第几位。**去重按工作项标识，不按行标识**——同一件事的
   * 两行标识本来就不同（`task-w1` 与 `member::阿岚::w1`），按行标识去重等于没去重。
   *
   * **为什么面板自己要防这件事。** 转录曾经真的为一条派给成员的工作项建过两行，状态
   * 来源不同、更新时机不同，屏幕上一张说「进行中」另一张说「已完成」（用户报过）。
   * 那个缺陷已经从源头修掉（`transcript-work.ts` 不再为成员 / 子代理另建任务行），
   * 但源头修好不等于这一层成立——**上游换个入口再产生重复（重放、续传、别的插件也建
   * 一行），这里照样会说两遍**。判据钉在自己身上才是结构性的。
   */
  const seenAt = new Map<string, number>();
  for (const row of rows) {
    if (!isActiveDockRow(row)) {
      continue;
    }
    const workId = workIdOfRow(row);
    const item = workId === undefined ? undefined : byId.get(workId);
    if (item !== undefined) {
      // **记账与"要不要出这一行"是两件事**：这里只说"这一项已经由转录行代表过了"。
      // 今天两轮用的是同一条终态判据，所以记账的先后还看不出行为差别；分开写是为了
      // 哪天两轮的判据分了岔时，不会静默变成同一项出两行。
      covered.add(item.id);
    }
    if (isDoneStatus(item?.status ?? row.status)) {
      continue;
    }
    const next = dockItemOfRow(row, item, byId);
    /*
     * `workflow` 认不出工作项标识（它本来就不是工作项），**不参与去重**——拿
     * `undefined` 当键会把一屏流程合并成一条，那比重复更糟。
     */
    const at = workId === undefined ? undefined : seenAt.get(workId);
    if (at === undefined) {
      if (workId !== undefined) {
        seenAt.set(workId, items.length);
      }
      items.push(next);
      continue;
    }
    /*
     * **原位替换，不追加也不挪位**：用户熟悉的那个顺序不该因为后来又冒出一行而重排。
     * 只有"后来这条带身份、原来那条没有"才换；反过来不换（已经带身份的不该被降级）。
     */
    const before = items[at];
    if (before !== undefined && carriesIdentity(next) && !carriesIdentity(before)) {
      items[at] = next;
    }
  }
  for (const item of tree) {
    if (!covered.has(item.id) && !isDoneStatus(item.status)) {
      items.push(dockItemOfWork(item, byId));
    }
  }
  return { items, progress: progressOf(tree) };
}

/**
 * 只有转录行、还没有树的那一档。
 *
 * **不是遗留兼容，是真实存在的一帧**：工作项的基线帧要等这一轮第一次碰工作项才发
 * （`publishingWorkStore`），在那之前 `workTrees` 里这条会话是空的，而转录里可能
 * 已经有子代理与流程在跑了。那时面板照样该显示它们。
 */
export function activeDockItemsOf(rows: readonly GuiRow[]): readonly DockItem[] {
  return activeDockViewOf(rows, []).items;
}
