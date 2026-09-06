/**
 * 团队活动面板的**派生层**（`topos-team-orchestration` D7 / D8）。
 *
 * ## 三个来源，各答各的一段
 *
 *  - **工作项树**（`WorkItemView[]`，`LiveState.workTrees[sessionId]`）：分母、状态、
 *    `dependsOn`、以及 `assigneeRef`（这一项派给了哪一位）。**名册能与树对起来，全靠
 *    最后那一栏**——在它上线之前，线上每一条成员项的 `assignee` 都是同一个常量，界面
 *    拿不到任何分组键。**那一栏不是成员名，得解一道**，见 {@link memberOfItem}。
 *  - **召唤目录里那张团队卡**（`SummonCard`）：人名、职业、头像、谁是主理人。这一半
 *    **不需要新协议**（D7 核实过的最重要一条事实），`rosterOf` 已经把它解析好了。
 *  - **黑板未读数**：由 `team-board-data.ts` 的 `unreadCountOf` 从记录与游标算出来，
 *    这里只**原样透传**。同一件事两处各算一遍必然漂移。
 *
 * ## 纯函数，且只此一处
 *
 * 与 `active-dock.ts` 同一条纪律：不新起 store、不另订阅一遍帧、不碰 DOM。切会话换一份
 * 入参，面板自然跟着换。组件那一侧一个判断都不该再写。
 *
 * ## 短号（D8）：派生的可读物，**不是标识**
 *
 * `t1` / `t2` / `t3` 是这里按树序编出来的。两条硬约束，**下一个改这份文件的人必须照办**：
 *
 *  1. **只在面板内部用**——不进任何模型请求、不进任何事件、不落盘。这份模块被 `@/` 那
 *     一侧的组件消费，除此之外没有第二个消费者，也不许有。
 *  2. **单独出现时必须当屏解析得了**。`workId` 按协议是不透明串，把它摆给用户看正是这个
 *     仓库**修过两次**的毛病（`process-names.ts` 的 `PROCESS_KIND_LABELS` 上方记着两次
 *     实测原话）。短号是那条禁令的**替代品，不是它的豁免**——区别在「当屏可解析」这五个
 *     字上：同一屏的依赖图区就是短号与标题的对应表，而 `workId` 在这个界面上没有任何
 *     一处对应表。因此 {@link TeamTaskRef} 仍然把 `code` 与 `title` 绑在同一个结构里
 *     （拿得到短号就一定拿得到标题），呈现那一侧据此保证单独出现的短号必带 `title`
 *     属性（见 `TeamTaskChip.tsx`，那条约束这一轮改写过）。
 *
 * **已知口子**（D7 末节，如实记）：短号按当前树序算，而工作区级的项在另一条会话里树序
 * 可能不同，因此它**跨会话不稳定**。面板是会话内的视图，可接受；哪天要在两条会话之间
 * 引用同一项，得换成别的东西。
 */
import { memberOfRef } from '@topos/plugin-team/member-ref';

import {
  rosterOf,
  type SummonCard,
  type SummonPerson,
} from '@/features/skill-catalog/model/index.js';
import { taskToneOf, type AgentTone } from '@/shared/lib/agent-identity.js';
import type { AvatarRef } from '@/shared/lib/avatar-source.js';
import { processState } from '@/shared/lib/process-names.js';
import type { WorkItemView, WorkViewStatus } from '@topos/core/protocol';

/**
 * 一项工作在面板上的**档位**。
 *
 * 与协议那六个状态是**多对一**：`failed` / `cancelled` 合成一档，因为面板答的是
 * 「现在该做什么」，而这两者对下一步的含义相同（这一项不会再往前走了）。它们在详情卡
 * 上仍然各说各的状态词（`statusLabel` 走 `processState`），不是把区别抹掉。
 */
export type TeamTaskPhase = 'active' | 'blocked' | 'pending' | 'done' | 'stopped';

/**
 * 状态到档位的**基础**映射。真正的档位还要过一道 {@link phaseOf}——
 * 「等前置」的项运行时**两种状态都可能报**，见那个函数。
 */
const PHASE_OF: Readonly<Record<WorkViewStatus, TeamTaskPhase>> = {
  in_progress: 'active',
  blocked: 'blocked',
  pending: 'pending',
  done: 'done',
  failed: 'stopped',
  cancelled: 'stopped',
};

/**
 * 每一档拿哪个状态去问色调。**面板不新建一张「状态 → 颜色」的表**——色调一律走
 * `taskToneOf`，与转录里的任务行同一个函数。
 *
 * `stopped` 那一档取 `failed` 而不是 `cancelled`：后者在 `taskToneOf` 里落中性档，
 * 而这一档在进度条上必须与「未开始」分得开。
 *
 * **节点色与图例色都从这张表问**（`nodesOf` 与 `progressOf` 各调一次 `taskToneOf`）。
 * 此前节点直接拿原始状态问，于是有两处对不上：一条 `cancelled` 的节点是中性色而它计入
 * 的那一段是暖色（当时如实记着这个代价）；`pending` + 未满足前置的项落进受阻档之后，
 * 那个代价会变成"节点中性、图例暖色、而两处数的是同一项"。**同一件事一屏两种颜色，
 * 色调就不再是索引**——从档位问一次，两处按构造相同。
 */
const PHASE_STATUS: Readonly<Record<TeamTaskPhase, WorkViewStatus>> = {
  active: 'in_progress',
  blocked: 'blocked',
  pending: 'pending',
  done: 'done',
  stopped: 'failed',
};

/**
 * 图例上每一档的说法。**术语走 `rules/user-facing-copy.md` 那张表**：不是「任务」。
 *
 * ## `blocked` 那一档为什么是「受阻」而不是「等待前置」
 *
 * **粗分类可以少说，不能说错。** 这一格数的是 `phase === 'blocked'`，而受阻有四种成因
 * ——`blockReason` 的四种取值里只有 `awaiting-dependency` 与 `dependsOn` 相关，加上前置
 * 指到本会话树之外那一种，**三种与前置无关**。写「等待前置」的话，一项 `awaiting-user`
 * 被数进那一格，用户读到的是"它在等别的工作项"，而真相是**"它在等你"**——那是字面错误，
 * 不是粒度粗。
 *
 * 而且它此前与成员卡那一档不同源：成员卡说「受阻」、图例说「等待前置」，**同一个产品里
 * 同一个状态两个说法**，正是这个仓库反复在修的那类毛病（「队长 / 主理人」那次同理）。
 *
 * **具体信息在说得出的地方说**：依赖图画的就是前置关系，详情卡第二行说得出「等待 t1」，
 * 成员卡在解析得出前置时也说「等待前置」。这一格是分档统计，用一个对四种成因都成立的
 * 词才是它该干的事——「受阻」是 `processState('blocked')` 的原词，本仓已有的说法。
 */
const PHASE_LABELS: Readonly<Record<TeamTaskPhase, string>> = {
  active: '进行中',
  blocked: '受阻',
  pending: '未开始',
  done: '已交付',
  stopped: '已中止',
};

/**
 * 进度条与图例的**固定档序**。写死而不是按计数排：一屏的档位顺序每次刷新都变的话，
 * 用户就得每次重新找那一格在哪儿。
 */
const PHASE_ORDER: readonly TeamTaskPhase[] = ['active', 'blocked', 'pending', 'done', 'stopped'];

/**
 * 计数为 0 也要进图例的那几档。
 *
 * **「已交付 0」是有信息量的**——它说的是"到此刻为止一件都还没交付"，而一格空白说不出
 * 这句话。其余两档（未开始 / 已中止）反过来：常态就是 0，恒摆着只是噪音。
 */
const CORE_PHASES: ReadonlySet<TeamTaskPhase> = new Set<TeamTaskPhase>([
  'active',
  'blocked',
  'done',
]);

/**
 * 一项工作**被指着**时的最小形状。**`code` 与 `title` 绑死在一起**，见文件头 D8 第二条。
 */
export interface TeamTaskRef {
  /** 工作项标识。**不上屏**，只用来对齐两个来源与做 React key。 */
  readonly workId: string;
  /** 面板内派生的短号（`t1`…）。**与 `title` 同时出现，绝不单独示人。** */
  readonly code: string;
  readonly title: string;
  readonly phase: TeamTaskPhase;
  readonly tone: AgentTone;
}

export interface TeamTaskNode extends TeamTaskRef {
  readonly status: WorkViewStatus;
  /** 状态词走 `processState`，与转录卡同源，面板不新造一个词。 */
  readonly statusLabel: string;
  /**
   * 这一项归谁的**归组键**。**一个字都不许上屏**——认得出时它是成员名，认不出时它就是
   * 线上那把原始 `assigneeRef`，而界面分不出手上这一个是哪一种（整段在 {@link memberOfItem}）。
   *
   * 要显示名字，用 {@link memberName}；那一栏 `undefined` 时呈现那一侧必须退到一句话，
   * **不许退到这一栏**。
   */
  readonly memberId?: string | undefined;
  /**
   * 说得出口的成员名。**只在这把键真的解得开时才有**。
   *
   * 它与 `memberId` 分成两栏，是因为这两件事此前被合成了一件，而合成的代价是实测的：
   * `member:research-team:researcher` 被当人名印到了屏幕上。分成两栏之后，"能不能显示"
   * 这个判断在类型上就摆着，下一个人想印错都得先绕过一次 `undefined`。
   */
  readonly memberName?: string | undefined;
  /**
   * 受阻成因的**不透明分类**（`WorkBlockedView.kind`，协议次版本 8 就在线上）。
   *
   * 此前 `nodesOf` 逐字段挑的时候漏了这一栏，于是「它在等你」（`awaiting-user`）与
   * 「它在等配额」在成员卡上逐字同形——而前者是四种成因里**唯一一种必须人动手**的。
   * 说不出成因是本端没取，不是运行时没发（`publish.ts` 的 `blockedViewOf` 四档全投）。
   */
  readonly blockedKind?: string | undefined;
  /** 前置。**只留树上解析得到的那些**——悬空标识画不出边，也不该画。 */
  readonly dependsOn: readonly string[];
  /**
   * 声明了、但**在这棵树上解析不到**的前置有几条。
   *
   * 依赖图不画悬空边是对的（那条边的另一端不在屏幕上），但**"这一项没有前置"与
   * "它的前置不在本次对话里"是两件事**：详情卡此前对后一种主动断言「无前置工作项」，
   * 而运行时的事实是它正卡在一个前置上——面板自己的规矩是"说不出就不编"，不是编反话。
   */
  readonly unresolvedDependsOn: number;
  /** 后继。由前置导出，不另取一份。 */
  readonly dependents: readonly string[];
  /** 依赖图里的列号（最长路径）。**成环时有限收敛**，见 `depthsOf`。 */
  readonly depth: number;
  /**
   * 点它该滚到转录哪一行（`data-dock-target`）。**按优先级排的候选，不是一个**——
   * 见 {@link anchorRowIdsOf}。
   */
  readonly anchorRowIds: readonly string[];
}

/**
 * 一位成员此刻**在做什么**。做成判别联合而不是一句拼好的话：措辞归组件，
 * 派生层只回答"是哪一档、指着哪一项"——用例因此断得住结构，不必断文案
 * （`topos/no-presentation-assertion`）。
 */
export type TeamMemberActivity =
  | { readonly kind: 'executing'; readonly task: TeamTaskRef }
  | {
      readonly kind: 'awaiting';
      readonly task: TeamTaskRef;
      readonly blocker: TeamTaskRef;
      /** 挡着它的那一项归谁。解析不到就不写这个键，界面跟着少说一句。 */
      readonly blockerOwner?: string | undefined;
      /**
       * 运行时报的受阻成因。**这一档也要带着它**，而它此前在这里被丢掉了。
       *
       * 「等前置」与「运行时说它受阻于某某」**不是互斥的两件事**：一项完全可以既写着
       * `dependsOn`、又被 `work_update status=blocked blockReason=awaiting-user` 标住。
       * 而这一层先问 {@link waitingOf}（只认 `dependsOn`）、命中就直接返回，于是那一档的
       * `blockedKind` 一个字都没上来——屏幕上只剩「等待前置」，
       * 而 `awaiting-user` 是四种受阻里**唯一一种必须人动手**的，它那句唯一可执行的
       * 下一步就此消失。
       *
       * 可达性不是理论上的：建 w1 → 建 w2(`dependsOn: [w1]`) → 对 w2 提交一次
       * `work_update status=blocked blockReason=awaiting-user`，两个条件同时成立。
       */
      readonly blockedKind?: string | undefined;
    }
  /**
   * 前置**已经永久死了**：挡着它的那一项是 `failed` / `cancelled`。
   *
   * 从 `awaiting` 里分出来，因为那一档的正当性逐字写着「`blocked`（等前置）**会自己
   * 往前走**——前置一 `done` 它就就绪」。前置终结之后它永远不会往前走：`plugin-work`
   * 的判据是 `done` 而不是"终态"（协议 `dependsOn` 那份注释也明写这一条），唯一出路是
   * 对前置提交一次 `work_waive awaiting-dependency`。
   *
   * **判据是"任意一条未满足的前置已中止"，不是"第一条"**：全部前置都得 `done` 才放行，
   * 因此只要有一条死了，这一项就已经死了——别的前置跑得再顺也救不回来。
   */
  | {
      readonly kind: 'stranded';
      readonly task: TeamTaskRef;
      readonly blocker: TeamTaskRef;
      readonly blockerOwner?: string | undefined;
      /** 与 `awaiting` 同一栏、同一条理由：运行时报的成因，派生层不丢。 */
      readonly blockedKind?: string | undefined;
    }
  | { readonly kind: 'ready'; readonly task: TeamTaskRef }
  /**
   * 这一项**受阻，而本端说不出在等什么**。
   *
   * 从 `ready` 里分出来是一次真缺陷的修复，不是洁癖：`ready` 此前被两种语义共用，
   * 而它们对应的档位相反。**四种受阻里三种落在这一支**——`blockReason` 是
   * `work_update` 的工具入参（四种取值只有 `awaiting-dependency` 与 `dependsOn` 相关，
   * 而 `tree.ts` 强制每条 `blocked` 都带原因），第四条路是 `dependsOn` 指向本会话树
   * 之外的项、被 `nodesOf` 的 `present` 滤掉。
   *
   * 合用一个 `kind` 的后果实测过：一位成员卡在「等用户拍板」上，成员卡写「未开始 /
   * 待开始 t1」，而同一屏的进度图例与提示条都说它受阻——**三句话里错的那一句，恰好
   * 把唯一需要用户动手的那一项说成了"还没轮到"**。
   *
   * **不带 `blocker`**：说不出就不编（与 `active-dock.ts` 的 `dependsOf` 同一条处置）。
   *
   * **但"在等什么"说得出**：`WorkBlockedView.kind` 协议次版本 8 就在线上，
   * `TeamTaskNode.blockedKind` 这一轮把它取了回来。屏幕上因此不再把「它在等你」
   * （`awaiting-user`，四种里唯一一种必须人动手的）与「它在等配额」写成同一句话。
   * 说不出的仍然是**卡在哪一项上**——那是 `blocker` 那个键的事，这一档确实没有。
   */
  | {
      readonly kind: 'stalled';
      readonly task: TeamTaskRef;
      /** 受阻成因的不透明分类。运行时没给就不写这个键，界面退到一句通用的。 */
      readonly blockedKind?: string | undefined;
    }
  /**
   * 手上还有项没交付，而**一件在跑的都没有**——`failed` / `cancelled` 那一档。
   *
   * 从 `settled` 的兜底里分出来同样是修一条会在生产上说谎的数字：此前
   * `activityOf` 只找 `active` / `blocked` / `pending`，一位手上只有一条 `failed`
   * 项的成员掉进兜底，卡上是「已完成」+「已完成全部分派的工作项」，而右边写着
   * **0/1**——同一张卡两句互相打脸，真相是"这一项跑砸了，没人在管"。
   */
  | { readonly kind: 'stopped'; readonly task: TeamTaskRef }
  | { readonly kind: 'settled' }
  | { readonly kind: 'unassigned' };

/**
 * 一位成员在名册上的**状态档**。八档，与 {@link TeamMemberActivity} 的八个 `kind`
 * 一一对应——**这个一一对应是有意的**：档位由活动那一支定，而活动那一支由工作项的
 * `phase` 与前置的状态定，中间不许再插一层映射。插了那一层就是那条 Critical 的成因：
 * `ready` 一个 `kind` 被两种 `phase`（`pending` 与 `blocked`）共用，于是屏幕上
 * 「未开始」与「等待前置」两种说法落在同一条项上。
 *
 * ## `blocked` 与 `pending` 为什么必须分开
 *
 * 它们此前合成一档 `waiting`，屏幕上都是「等待中」。三期落地 `WorkItem.hold` 之后那个
 * 词对其中一半是**错的**：
 *
 *  - `blocked`（等前置）**会自己往前走**——前置一 `done` 它就就绪，「等待」是准确的；
 *  - `pending` 在三期之后只剩两种长期成因：**那个人正忙**，或者**主理人用 `hold` 压着**。
 *    后者不推它永远不动，而「等待中」暗示的恰恰是"再等等就好"。
 *
 * 三期之前 `pending` 意味着主理人还没手动推，两者的差别没这么要紧；三期把自动派发打开
 * 之后，`pending` 变成瞬态，**能长期停在那儿的就只剩被压住那一种**。
 *
 * **`hold` 不上线**（抬次版本的事，本轮不做），因此面板分不出这两种成因——措辞因此
 * 按**最坏那一种**取：`pending` 那一档说「未开始」，一个对两种成因都成立、且不承诺
 * 会自动前进的词（它也正是进度图例里 `pending` 那一档的用词，同一件事同一个说法）。
 *
 * ## 「等前置」不看 `phase`，看 `dependsOn` 与前置的状态
 *
 * **一项在等前置时，运行时报 `blocked` 还是 `pending`，两种都到得了盘上**，而这一层
 * 不许押其中一种：
 *
 *  - 报 `blocked`：一次显式的 `work_update status=blocked blockReason=awaiting-dependency`；
 *    运行时若在建项时就按未满足的 `dependsOn` 落 `blocked`（`tree.ts` 的 `applyCreate`
 *    那条迁移），`work_create` 的产物也直接是这一种。
 *  - 报 `pending`：建项时前置**已经满足**、之后那条前置被 `reopen` 掀回未完成；或者
 *    一次显式的 `work_update status=pending`（`tree.ts` 的 `applyReopen` 就把状态压回
 *    `pending` 并清掉 `blockReason`）。
 *
 * 只认 `phase === 'blocked'` 的话，第二种会落进「未开始」——一个明写着"不承诺会自动
 * 前进"的词，对这一种恰恰是错的（它**会**自动前进）。
 *
 * 所以判据落在 {@link phaseOf}：`pending` + 有未满足的前置**就是受阻档**，一屏之内
 * 进度条、图例、依赖图节点、提示条与成员卡因此按构造说同一句话。挡着它的**具体是哪
 * 一项、那一项死没死**由 {@link waitingOf} 答——那是成员卡才要的第二层。
 *
 * **这一层与运行时那条迁移是互补的，不是冗余**：迁移管的是建项那一刻，这里管的是此后
 * 任何一次让状态与前置对不上的改动。迁移在不在，这一层给出的档位都一样。
 */
export type TeamMemberState =
  'working' | 'blocked' | 'stranded' | 'stalled' | 'pending' | 'stopped' | 'settled' | 'idle';

export interface TeamMemberView {
  /**
   * 归组键。**一个字都不上屏**——名册上那几位它是 agent 名，树上冒出来的那几位它可能是
   * 线上那把不透明的 `assigneeRef`（见 {@link TeamTaskNode.memberId}）。要显示用
   * {@link displayName}，那一栏在每一档下都是说得出口的。
   */
  readonly id: string;
  /** 屏幕上那个称呼。**任何一档下都说得出口**，认不出时是 {@link UNRESOLVED_MEMBER_NAME}。 */
  readonly displayName: string;
  readonly profession?: string | undefined;
  readonly avatar?: AvatarRef | undefined;
  /**
   * 这一位**在不在名册上**。`false` 即 fail open 的那一档：树上有项指着他，而团队卡里
   * 没有这个人（换过成员表、一条跨会话的老项、或者那把键根本解不开）。**照常显示，
   * 不吞**——吞掉的后果是分子分母对不上而屏幕上没有任何一处说得出为什么。
   *
   * **它不等于"叫得出名字"**：这一档下 {@link displayName} 照样是说得出口的一句话，
   * 可能是那位成员的名字，也可能是「未识别的成员」。**呈现那一侧不许拿它去决定要不要
   * 退到 `id`**——那一栏在任何一档下都不上屏。
   */
  readonly known: boolean;
  readonly done: number;
  readonly total: number;
  readonly state: TeamMemberState;
  readonly activity: TeamMemberActivity;
  /** 分派给这一位的全部工作项，按树序。徽章上那一排短号。 */
  readonly assigned: readonly TeamTaskRef[];
  /**
   * 点这张卡滚到转录哪一行（按优先级排的候选，见 {@link anchorRowIdsOf}）。
   * 没有在跑的项时指着分派给他的第一项；**一项都没分到时是空表**，那张卡因此
   * 渲染成非交互元素。
   */
  readonly anchorRowIds: readonly string[];
}

export interface TeamProgressSegment {
  readonly id: TeamTaskPhase;
  readonly label: string;
  readonly count: number;
  readonly tone: AgentTone;
  /** 这一档要不要出现在图例里。见 {@link CORE_PHASES}。 */
  readonly legend: boolean;
}

/**
 * 提示条那一句。同样是判别联合，理由与 {@link TeamMemberActivity} 一样。
 * 树上一项都没有时是 `undefined`——**不摆一条没有内容的提示条**。
 */
export type TeamHint =
  | {
      readonly kind: 'blocked';
      readonly task: TeamTaskRef;
      /** 除它以外还有几项也在等前置。 */
      readonly others: number;
      /** 此刻不受前置约束、推得动的还有几项。 */
      readonly movable: number;
    }
  | { readonly kind: 'running'; readonly count: number }
  | { readonly kind: 'idle'; readonly count: number }
  /**
   * **一件推得动的都没有，而树上还有没交付的项**——`failed` / `cancelled` 那一档。
   *
   * 从 `settled` 的兜底里分出来是修一条会在生产上说谎的话：`hintOf` 此前的分支是
   * blocked → active → pending → **else settled**，`stopped` 一档没有出口。团队全军
   * 覆没那一刻（两项都归同一位、一条 `failed` 一条 `cancelled`），屏幕上是
   * 「0/2 已交付」「已交付 0 · 已中止 2」，而**顶上那句总结全局的话说「全部工作项已
   * 交付」**——用户据此收工。一成一败同样落这里，「1/2 已交付」紧挨着「全部已交付」。
   *
   * **成员卡那一层早就修过这个 bug（`stopped` 那一支），提示条这一层漏了**，而提示条
   * 是这块面板上唯一一句总结全局的话。
   */
  | { readonly kind: 'stopped'; readonly count: number; readonly done: number }
  | { readonly kind: 'settled' };

export interface TeamActivityStats {
  /** 成员数。**不含主理人**——他在自己那张卡上。 */
  readonly members: number;
  readonly done: number;
  readonly total: number;
  /** 黑板未读数，原样透传。 */
  readonly unread: number;
}

export interface TeamLeaderView {
  readonly id: string;
  /**
   * **这个团队的定义里到底有没有一位主理人。**
   *
   * `false` 是一个真实到过盘上的状态，不是理论上的：`topos-host` 的 `summon.ts` 对
   * **解析不过**的 `TEAM.md` **故意**保留可见（`lead: config?.leader ?? ''`、
   * `members: []`，注释明写「整条剔掉的现象是我写的团队不见了」），而
   * `assertSummonable` 只校验 id 在清单里——**这样的团召唤得动**。
   *
   * 于是 `rosterOf` 走它那条 `lead === ''` 的空分支，主理人卡拿到一个空的展示名：
   * 屏幕上是「主理人」四个字后面跟一片空白、`title=""`、旁边还挂着常量职责短语，
   * 而**整块面板没有一处说得出"这个团的定义读不出来"**。
   *
   * 派生层知道这个状态存在（`rosterOf` 就在隔壁为它写了分支），所以由这一栏把它
   * 交出去，让呈现那一侧摆一条说得出下一步的降级提示——**不许**把空串换成
   * `card.id` 顶上，那是把不透明标识摆给用户，正是 D8 禁的。
   */
  readonly known: boolean;
  /** 主理人的展示名。`known` 为 `false` 时是空串，**呈现那一侧不许摆它**。 */
  readonly displayName: string;
  readonly profession?: string | undefined;
  readonly avatar?: AvatarRef | undefined;
  /** 已分派出去的工作项数。 */
  readonly assigned: number;
  /** 分派给了几位。 */
  readonly assignees: number;
  /** 此刻有几位在执行。 */
  readonly working: number;
}

export interface TeamActivityView {
  /** 抬头用**这个团队自己的展示名**（D7：不抄参考图里那个别家产品名）。 */
  readonly teamName: string;
  readonly stats: TeamActivityStats;
  readonly leader: TeamLeaderView;
  readonly progress: readonly TeamProgressSegment[];
  readonly hint?: TeamHint | undefined;
  readonly members: readonly TeamMemberView[];
  readonly tasks: readonly TeamTaskNode[];
}

export interface TeamActivityInput {
  readonly card: SummonCard;
  readonly tree: readonly WorkItemView[];
  readonly unread: number;
}

/**
 * 这一项在面板上落哪一档。
 *
 * **`pending` + 有未满足的前置 ⇒ 受阻**，尽管运行时报的是 `pending`。这不是替运行时
 * 改状态，是把面板自己那句话说对：状态与前置对得上不上，是**两次独立的写**，中间任何
 * 一次改动都能让它们错开——一条前置被 `reopen` 掀回未完成，后继的 `status` 不会跟着变；
 * `applyReopen` 自己也把状态压回 `pending` 并清掉 `blockReason`。运行时在建项那一刻按
 * 未满足的 `dependsOn` 落不落 `blocked`，改变不了这一条（整段在 {@link TeamMemberState}）。
 *
 * **判在这一层而不是只判在成员卡那一层**，理由是一屏之内不许自相矛盾：档位同时喂着
 * 进度条、图例、依赖图节点、提示条与成员卡。只在其中一处认这件事，屏幕上就会出现
 * 「t2 受阻」紧挨着「受阻 0 · 未开始 2」——正是这块面板反复在修的那类毛病。
 *
 * **未满足**取 `!== 'done'`：协议 `dependsOn` 那份注释明写这条读法（一条 `failed` 的
 * 前置同样挡住后继）。解析不到的前置**不算**——那一条的另一端不在这棵树上，本端说不出
 * 它满没满足，编一个"受阻"与编一个"就绪"一样是编。
 */
function phaseOf(
  item: WorkItemView,
  resolvedDeps: readonly string[],
  statusOf: ReadonlyMap<string, WorkViewStatus>,
): TeamTaskPhase {
  const base = PHASE_OF[item.status] ?? 'pending';
  if (base !== 'pending') {
    return base;
  }
  return resolvedDeps.some((id) => statusOf.get(id) !== 'done') ? 'blocked' : 'pending';
}

/**
 * 名册上认不出的那一位怎么称呼。**绝不退回那把键本身**——D8 与
 * `rules/user-facing-copy.md` 禁令一说的就是这件事，而它正是这一轮实测在屏幕上看到的。
 *
 * 措辞取"未识别"而不是"未知"：前者说的是**本端没认出来**（事实），后者读起来像
 * "这个人不存在"。这一档下面那半张卡照常摆着——分派了几项、在跑还是卡着，全都说得出，
 * 说不出的只有名字这一格。
 */
const UNRESOLVED_MEMBER_NAME = '未识别的成员';

/**
 * 线上那把 `assigneeRef` → **归组键 + 说得出口的名字**（后者可能没有）。
 *
 * ## 这一道解析不是可选的
 *
 * `assigneeRef` 是成员那一支的**并发键**，它带团队限定（`member:<团队>:<成员名>`）：
 * 成员名是 `TEAM.md` 里的自由文本，两个团各有一位 `reviewer` 是正常配置，而
 * `@topos/plugin-work` 那道闸扫的是整份索引、不看团队——不加限定，两团的同名成员互相
 * 锁死并发键。
 *
 * 这一层从前拿这把键**直接**去匹配名册，实测四条后果，每一条用户可见：两人团队显示四张
 * 成员卡（真人两张 + 键两张）；真实成员全部「未分派」、`total` 为 0，而他们的活正在跑；
 * 屏幕上直接印出 `member:research-team:researcher` 当人名；`anchorRowIds` 拼出
 * `member::member:research-team:researcher::w1`，而转录行是 `member::researcher::w1`，
 * 锚点全部落空。
 *
 * ## 格式的知识只许有一处
 *
 * 因此**不在这里拆字符串**，走 `@topos/plugin-team/member-ref` 的 `memberOfRef`——
 * 造与解在同一个文件里，界面与运行时引的是同一份，而那一份的判据是**严格逆**（解出来
 * 再编一次要与原串逐字相等）。上一轮断掉的根因就是这个格式当时没有唯一归属：造那一端
 * 改了，解那一端（这里的字符串拼接）没有人知道要跟着改。
 *
 * ## 认不出：那一项照常显示，但**那把键不许上屏**
 *
 * `memberOfRef` 回 `undefined` 是一档正常状态：加限定之前落盘的成员项，`ref` 就是裸
 * 成员名（记录只追加、老项不会被补成新格式）；别的执行体也往这一栏写自己键空间里的串。
 *
 * **这两种界面分不出**，所以这里**一个字都不当人名交出去**——"它可能恰好是个人名"
 * 不是把不透明标识摆给用户的理由。于是分两栏：`id` 只做归组与 React key（同一把键的项
 * 仍然归到同一张卡上，分子分母对得上），`name` 缺席。
 *
 * **称呼此后只许从名册取。** 归组键落在名册上时，那张卡照名册显示——屏幕上出现的是
 * 名册里的人名，那把键仍然一个字都没上屏；落不到名册上才退到
 * {@link UNRESOLVED_MEMBER_NAME}。这一条是必须的，不是宽松：升级前的 `ref` 就是
 * `params.member`（**有据可查的历史格式，不是猜**），少了它，那些会话里每一位正在跑活的
 * 真实成员都会显示「0/0 · 尚未分派」，旁边一张无名卡替她扛着分子——同一屏两句互相打脸，
 * 而这正是这一轮在修的那类毛病。禁令守的是"不许印那把键"，不是"不许认那一位"。
 *
 * **吞掉同样不行**：那一项的活正在跑，吞了之后分子分母对不上，而屏幕上没有任何一处
 * 说得出为什么——fail open 的方向从来是对的，错的只是它当时退到了哪儿。
 */
function memberOfItem(
  ref: string | undefined,
): { readonly id: string; readonly name?: string } | undefined {
  if (ref === undefined || ref === '') {
    return undefined;
  }
  const parsed = memberOfRef(ref);
  return parsed === undefined ? { id: ref } : { id: parsed.member, name: parsed.member };
}

/**
 * 这一项在转录里的锚点行标识。**按优先级排的候选表，不是一个。**
 *
 * ## 为什么一个不够
 *
 * **拼进去的是归组键，而它在认得出时就是成员名**：转录那一行由 `member.started` 的
 * `member` 字段建出来，那一栏是裸成员名（`params.member` 那一半，与并发键不是同一样
 * 东西）。拿 `assigneeRef` 原样去拼会得到 `member::member:<团队>:<成员名>::<id>`，
 * 一个 DOM 里永远不存在的标识——而那一档不报错，只是每一次点击都落空。
 *
 * 解不开的那一档照样把这条候选给出去：**这是 DOM 键不是人名**（`data-dock-target`，
 * 不进任何可见文本），而升级前落盘的项那把键恰恰就是裸成员名——不给的话，那些项从此
 * 只剩任务行一条候选，而任务行在成员卡到场之后就被撤了。给错了也不过是这一条候选落空，
 * 后面还有 `task-<id>` 接着。
 *
 * 成员行（`member::<成员名>::<工作项标识>`，形状归 `transcript-member.ts`）**只由
 * `member.started` 建出来**——成员执行体真的跑起来那一刻。一条 `pending`、被 `hold`
 * 压着、或者排在同一位后面的成员项，那一行**在 DOM 里根本不存在**，三档降级链全部
 * 落空，屏幕上只剩「该工作项尚未在当前对话记录中出现」。
 *
 * 而这一项在转录里**是有位置的**：`transcript-work.ts` 的 `representedByOwnCard` 专门
 * 为此保留了它的 `task-<id>` 行（"有就让位，没有就先由任务行替它站着"），
 * `TaskListCard.tsx` 给它挂着 `data-dock-target="task-<id>"`。此前面板不去要那个锚点。
 *
 * ## 为什么不按状态挑一个
 *
 * 按状态猜"成员行到没到场"会漏掉一档：一项先 `in_progress`（成员行已建、任务行已撤）
 * 之后被 `work_update` 改成 `blocked`，那时成员行仍在而任务行早没了——挑 `task-<id>`
 * 反而把一个本来点得动的项点死。**这两行按构造互斥**（成员行一到场，
 * `withoutTaskRowOf` 就撤掉任务行），所以两个都给、谁在滚谁，是这一层唯一说得出真话
 * 的做法：面板不知道那张卡到没到场，也不该猜。
 *
 * 两个都不在仍然不是错误：那一项可能早已被转录的渲染窗口挤出去，
 * 三档降级链（`dock-shell.ts` 的 `navigateToDockTarget`）会给出一条看得见的反馈。
 */
function anchorRowIdsOf(workId: string, memberId: string | undefined): readonly string[] {
  const task = `task-${workId}`;
  return memberId === undefined ? [task] : [`member::${memberId}::${workId}`, task];
}

/**
 * 每一项的列号 = 从没有前置的那些项算起的**最长路径**。
 *
 * **成环时必须收敛**（清单点名的边界）：`visiting` 里已经有的那一个是回边，按"没有前置"
 * 处理，深度到此为止。得到的列号在环上依访问顺序而定——**那是可接受的**：环本身就是一份
 * 自相矛盾的声明，面板要做的是把它画出来让人看见，而不是替它挑一个正确答案。
 */
function depthsOf(deps: ReadonlyMap<string, readonly string[]>): ReadonlyMap<string, number> {
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (id: string): number => {
    const cached = memo.get(id);
    if (cached !== undefined) {
      return cached;
    }
    if (visiting.has(id)) {
      return 0;
    }
    visiting.add(id);
    let depth = 0;
    for (const dep of deps.get(id) ?? []) {
      depth = Math.max(depth, walk(dep) + 1);
    }
    visiting.delete(id);
    memo.set(id, depth);
    return depth;
  };
  for (const id of deps.keys()) {
    walk(id);
  }
  return memo;
}

function refOf(node: TeamTaskNode): TeamTaskRef {
  return {
    workId: node.workId,
    code: node.code,
    title: node.title,
    phase: node.phase,
    tone: node.tone,
  };
}

function nodesOf(tree: readonly WorkItemView[]): readonly TeamTaskNode[] {
  const present = new Set(tree.map((item) => item.id));
  const deps = new Map<string, readonly string[]>(
    tree.map((item) => [item.id, (item.dependsOn ?? []).filter((id) => present.has(id))]),
  );
  const depths = depthsOf(deps);
  const dependents = new Map<string, string[]>(tree.map((item) => [item.id, []]));
  for (const [id, list] of deps) {
    for (const dep of list) {
      dependents.get(dep)?.push(id);
    }
  }
  const statusOf = new Map(tree.map((item) => [item.id, item.status]));
  return tree.map((item, index) => {
    const resolved = deps.get(item.id) ?? [];
    const phase = phaseOf(item, resolved, statusOf);
    /*
     * **整块面板只在这一处碰 `assigneeRef`。** 往下每一处（分组、名册匹配、锚点、
     * 「归谁」那半句）拿到的都是解析之后那两栏——多一处解析就多一处会漏改的地方，
     * 而上一轮断掉正是漏改一处的结果。
     */
    const member = memberOfItem(item.assigneeRef);
    return {
      workId: item.id,
      // 树序即落盘顺序：新项追加在末尾，因此已有项的号不变（D8）。
      code: `t${index + 1}`,
      title: item.title,
      phase,
      // **色调按档位问，不按原始状态问**——见 `PHASE_STATUS` 那份注释。
      tone: taskToneOf(PHASE_STATUS[phase]),
      status: item.status,
      statusLabel: processState(item.status),
      ...(member === undefined ? {} : { memberId: member.id }),
      ...(member?.name === undefined ? {} : { memberName: member.name }),
      ...(item.blocked === undefined ? {} : { blockedKind: item.blocked.kind }),
      dependsOn: resolved,
      unresolvedDependsOn: (item.dependsOn ?? []).length - resolved.length,
      dependents: dependents.get(item.id) ?? [],
      depth: depths.get(item.id) ?? 0,
      anchorRowIds: anchorRowIdsOf(item.id, member?.id),
    };
  });
}

/**
 * 这一项此刻**在等哪一条前置，以及那条前置是不是已经死了**。不在等就回 `undefined`。
 *
 * **判据是 `dependsOn` 与前置的状态，不是这一项自己的 `phase`**——理由整段在
 * {@link TeamMemberState} 的末节（等前置的项运行时报 `blocked` 还是 `pending`，两种都
 * 到得了盘上，这一层不许押其中一种）。
 *
 * **它答的是"卡在哪一项上"，不是"为什么卡着"。** 后者是 `blockedKind` 那一栏，由
 * {@link blockedByOf} 一并带出去——两件事都说得出时都说，这里回 `undefined` 只意味着
 * 本端在这棵树上找不到挡着它的那一项。
 *
 * **"未满足"取 `!== 'done'` 而不是"非终态"**：协议 `dependsOn` 那份注释明写这条读法，
 * 一条 `failed` 的前置同样挡住后继（"必经"说的是"必须完成"，不是"必须收尾"）。
 *
 * **`dead` 看的是"任意一条未满足的前置已中止"**：全部前置都得 `done` 才放行，所以只要
 * 有一条终结了，这一项就再也不会自己往前走——别的前置跑得再顺也救不回来。挑出来上屏的
 * 就是那条死的，因为它才是用户要处置的那一条（`work_waive awaiting-dependency`）。
 * 都活着时按协议取**第一条**未满足的：写下的顺序就是声明者心里的优先顺序。
 */
function waitingOf(
  node: TeamTaskNode,
  byId: ReadonlyMap<string, TeamTaskNode>,
): { readonly blocker: TeamTaskNode; readonly dead: boolean } | undefined {
  const unmet = node.dependsOn
    .map((id) => byId.get(id))
    .filter((dep): dep is TeamTaskNode => dep !== undefined && dep.phase !== 'done');
  const dead = unmet.find((dep) => dep.phase === 'stopped');
  if (dead !== undefined) {
    return { blocker: dead, dead: true };
  }
  const first = unmet[0];
  return first === undefined ? undefined : { blocker: first, dead: false };
}

/**
 * 「等前置」与「前置已死」两档共用的那份形状：挡着它的是哪一项、那一项归谁、
 * **以及运行时对这一项自己报的受阻成因**。
 *
 * 最后那一栏是这一轮补上的：这两档从前只答"卡在哪一项上"，于是一项**既等前置、又被
 * 运行时标成 `awaiting-user`** 的工作，屏幕上只说得出前半句。派生层的规矩是"说不出就
 * 不编"，不是"说得出也不说"。
 */
function blockedByOf(
  task: TeamTaskNode,
  blocker: TeamTaskNode,
  nameOf: ReadonlyMap<string, string>,
): { task: TeamTaskRef; blocker: TeamTaskRef; blockerOwner?: string; blockedKind?: string } {
  const owner = blocker.memberId === undefined ? undefined : nameOf.get(blocker.memberId);
  return {
    task: refOf(task),
    blocker: refOf(blocker),
    ...(owner === undefined ? {} : { blockerOwner: owner }),
    ...(task.blockedKind === undefined ? {} : { blockedKind: task.blockedKind }),
  };
}

/**
 * 一位成员此刻在做什么。**先看在跑的，再看被挡的，最后才看还没开始的**——这个顺序就是
 * 「现在该做什么」这句话的答案顺序。
 *
 * **被挡的只在 `blocked` 档里找，不必再扫一遍 `pending`**：`phaseOf` 已经把
 * 「`pending` + 有未满足的前置」归进了受阻档，于是留在 `pending` 里的按构造一条未满足
 * 的前置都没有——再扫一遍是把同一个判据写第二遍，而写两遍的那两份迟早只改一份。
 */
function activityOf(
  mine: readonly TeamTaskNode[],
  byId: ReadonlyMap<string, TeamTaskNode>,
  nameOf: ReadonlyMap<string, string>,
): TeamMemberActivity {
  if (mine.length === 0) {
    return { kind: 'unassigned' };
  }
  const running = mine.find((node) => node.phase === 'active');
  if (running !== undefined) {
    return { kind: 'executing', task: refOf(running) };
  }
  const blocked = mine.filter((node) => node.phase === 'blocked');
  for (const node of blocked) {
    const waiting = waitingOf(node, byId);
    if (waiting === undefined) {
      continue;
    }
    const shape = blockedByOf(node, waiting.blocker, nameOf);
    return waiting.dead ? { kind: 'stranded', ...shape } : { kind: 'awaiting', ...shape };
  }
  const stalled = blocked[0];
  if (stalled !== undefined) {
    /*
     * 运行时说它卡着，而本端这份树说不出卡在**哪一项**上——**受阻的另外三种原因，加上
     * 前置指到树外那一种**。它**不是 `ready`**：合用那个 `kind` 会让档位落到「未开始」，
     * 而这一项恰恰是卡住的那一条（整段理由在 `stalled` 那一支的注释里）。
     *
     * "在等什么"这一句**说得出**，由 `blockedKind` 带出去——它协议次版本 8 就在线上，
     * 只是此前 `nodesOf` 没取。
     */
    return {
      kind: 'stalled',
      task: refOf(stalled),
      ...(stalled.blockedKind === undefined ? {} : { blockedKind: stalled.blockedKind }),
    };
  }
  const ready = mine.find((node) => node.phase === 'pending');
  if (ready !== undefined) {
    return { kind: 'ready', task: refOf(ready) };
  }
  /*
   * **`settled` 只在手上每一项都 `done` 时才成立。** 少了这一支，一位手上只有失败项
   * 的成员会被写成「已完成」而分子分母对不上（见 `stopped` 那一支的注释）。
   */
  const stopped = mine.find((node) => node.phase === 'stopped');
  return stopped === undefined ? { kind: 'settled' } : { kind: 'stopped', task: refOf(stopped) };
}

const MEMBER_STATES: Readonly<Record<TeamMemberActivity['kind'], TeamMemberState>> = {
  executing: 'working',
  awaiting: 'blocked',
  stranded: 'stranded',
  stalled: 'stalled',
  ready: 'pending',
  stopped: 'stopped',
  settled: 'settled',
  unassigned: 'idle',
};

function memberViewOf(
  person: { id: string; displayName: string; profession?: string; avatar?: AvatarRef },
  known: boolean,
  mine: readonly TeamTaskNode[],
  byId: ReadonlyMap<string, TeamTaskNode>,
  nameOf: ReadonlyMap<string, string>,
): TeamMemberView {
  const activity = activityOf(mine, byId, nameOf);
  /*
   * **活动那一支指名道姓说了哪一项，锚点就跟着它**；只有 `settled` / `unassigned`
   * 两档说不出具体哪一项，才退到手上的第一项。判据用 `'task' in activity` 而不是把
   * `kind` 逐个列一遍——列一遍的那份表会在下一次新增档位时静默漏掉一档。
   */
  const anchorSource = 'task' in activity ? byId.get(activity.task.workId) : mine[0];
  return {
    id: person.id,
    displayName: person.displayName,
    ...(person.profession === undefined ? {} : { profession: person.profession }),
    ...(person.avatar === undefined ? {} : { avatar: person.avatar }),
    known,
    done: mine.filter((node) => node.phase === 'done').length,
    total: mine.length,
    state: MEMBER_STATES[activity.kind],
    activity,
    assigned: mine.map(refOf),
    anchorRowIds: anchorSource?.anchorRowIds ?? [],
  };
}

/** 人名缺席就退到 agent 名——**与 `memberLinesOf` 同一条回退**，不编一个称呼。 */
function displayNameOf(person: SummonPerson): string {
  return person.displayName ?? person.id;
}

function progressOf(nodes: readonly TeamTaskNode[]): readonly TeamProgressSegment[] {
  return PHASE_ORDER.map((phase) => {
    const count = nodes.filter((node) => node.phase === phase).length;
    return {
      id: phase,
      label: PHASE_LABELS[phase],
      count,
      tone: taskToneOf(PHASE_STATUS[phase]),
      legend: count > 0 || CORE_PHASES.has(phase),
    };
  });
}

/**
 * 提示条那一句。**分档顺序与成员卡同一条**：受阻的先说，在跑的次之，推得动的次之，
 * 走不下去的再次之，全交付了最后。
 *
 * **它只问 `phase`，一个判据都不自己重写**——「等前置的项算不算受阻」这件事已经在
 * {@link phaseOf} 里答过了，这里再答一遍就是让同一屏的两个数字各按各的规矩算。
 * 那也顺带修好了「推得动的还有几项」：等前置的项不再落在 `pending` 里，`movable`
 * 因此不会把它数进去（此前系统性偏大，而用户正是照着它决定要不要再等）。
 *
 * **`settled` 只在每一项都 `done` 时才成立。** 此前的分支是
 * blocked → active → pending → **else settled**，`stopped` 那一档没有出口：团队全军
 * 覆没那一刻，同一屏上「0/2 已交付」配着一句「全部工作项已交付」。
 */
function hintOf(nodes: readonly TeamTaskNode[]): TeamHint | undefined {
  if (nodes.length === 0) {
    return undefined;
  }
  const countOf = (phase: TeamTaskPhase) => nodes.filter((node) => node.phase === phase).length;
  const first = nodes.find((node) => node.phase === 'blocked');
  if (first !== undefined) {
    return {
      kind: 'blocked',
      task: refOf(first),
      others: countOf('blocked') - 1,
      movable: countOf('active') + countOf('pending'),
    };
  }
  if (countOf('active') > 0) {
    return { kind: 'running', count: countOf('active') };
  }
  if (countOf('pending') > 0) {
    return { kind: 'idle', count: countOf('pending') };
  }
  return countOf('stopped') === 0
    ? { kind: 'settled' }
    : { kind: 'stopped', count: countOf('stopped'), done: countOf('done') };
}

function leaderViewOf(
  card: SummonCard,
  lead: SummonPerson | undefined,
  nodes: readonly TeamTaskNode[],
): TeamLeaderView {
  const assignedNodes = nodes.filter((node) => node.memberId !== undefined);
  const assignees = new Set(assignedNodes.map((node) => node.memberId));
  const working = new Set(
    assignedNodes.filter((node) => node.phase === 'active').map((node) => node.memberId),
  );
  return {
    id: lead?.id ?? card.lead,
    /*
     * **判据是名册里有没有那一位，不是 `card.lead` 非空。** 两者今天等价（`rosterOf`
     * 在 `lead === ''` 时不产出主理人行），但等价是那份实现的细节；照着它写等于把同一个
     * 判断抄了第二遍，而抄两遍必然有一遍先改。
     */
    known: lead !== undefined,
    displayName: lead === undefined ? '' : displayNameOf(lead),
    ...(lead?.profession === undefined ? {} : { profession: lead.profession }),
    ...(lead?.avatar === undefined ? {} : { avatar: lead.avatar }),
    assigned: assignedNodes.length,
    assignees: assignees.size,
    working: working.size,
  };
}

/**
 * 面板一屏要的全部。**纯函数**：同一份入参永远算出同一份结果。
 *
 * 名册的合成顺序是**先团队卡、后树**：卡上那几位按清单顺序排在前面（用户在目录页见过
 * 的就是这个顺序），树上冒出来、卡上没有的接在后面。反过来会让一次 fail open 把整份
 * 名册重排——而名册是靠位置记住的。
 */
export function teamActivityViewOf(input: TeamActivityInput): TeamActivityView {
  const { card, tree, unread } = input;
  const nodes = nodesOf(tree);
  const byId = new Map(nodes.map((node) => [node.workId, node]));
  const roster = rosterOf(card);
  const lead = roster.find((person) => person.lead);
  const listed = roster.filter((person) => !person.lead);
  const knownIds = new Set(roster.map((person) => person.id));
  /*
   * 树上冒出来、名册上没有的那几位。**两种成因，屏幕上的处置不同**：
   *
   *  - 那把键**解得开**（`memberName` 在场）——它是一个具名条目，只是这张团队卡上没有
   *    这个人（换过成员表、或者一条跨会话的老项）。名字照常显示。
   *  - 那把键**解不开**——升级前落盘的裸成员名，或者别人键空间里的一个串，而界面分不出
   *    是哪一种。这一档退到 {@link UNRESOLVED_MEMBER_NAME}，**绝不把键印出来**。
   *
   * 两种都**照常出一张卡**：他们手上的项正在跑，吞掉之后分子分母对不上。
   */
  const strayNames = new Map<string, string>();
  for (const node of nodes) {
    if (node.memberId !== undefined && !knownIds.has(node.memberId)) {
      strayNames.set(node.memberId, node.memberName ?? UNRESOLVED_MEMBER_NAME);
    }
  }
  const strays = [...strayNames.keys()];
  const nameOf = new Map<string, string>([
    ...roster.map((person) => [person.id, displayNameOf(person)] as const),
    ...strayNames,
  ]);
  const hint = hintOf(nodes);
  const minesOf = (id: string) => nodes.filter((node) => node.memberId === id);
  const members: readonly TeamMemberView[] = [
    ...listed.map((person) =>
      memberViewOf(
        {
          id: person.id,
          displayName: displayNameOf(person),
          ...(person.profession === undefined ? {} : { profession: person.profession }),
          ...(person.avatar === undefined ? {} : { avatar: person.avatar }),
        },
        true,
        minesOf(person.id),
        byId,
        nameOf,
      ),
    ),
    ...strays.map((id) =>
      memberViewOf(
        { id, displayName: strayNames.get(id) ?? UNRESOLVED_MEMBER_NAME },
        false,
        minesOf(id),
        byId,
        nameOf,
      ),
    ),
  ];
  return {
    teamName: card.displayName ?? card.id,
    stats: {
      members: members.length,
      done: nodes.filter((node) => node.phase === 'done').length,
      total: nodes.length,
      unread,
    },
    leader: leaderViewOf(card, lead, nodes),
    progress: progressOf(nodes),
    ...(hint === undefined ? {} : { hint }),
    members,
    tasks: nodes,
  };
}

/**
 * 一个节点所在的**整条依赖链**：它自己 + 全部前置的前置 + 全部后继的后继。
 *
 * 参考图那句「悬停高亮依赖链」指的就是这一整条，不是相邻一层——相邻一层答不了
 * 「动了这一项，还有哪些跟着动」。
 *
 * **成环安全**：`seen` 既是结果也是访问记录，回边碰到已访问的点就停。
 */
export function teamChainOf(tasks: readonly TeamTaskNode[], workId: string): ReadonlySet<string> {
  const byId = new Map(tasks.map((task) => [task.workId, task]));
  const seen = new Set<string>();
  if (!byId.has(workId)) {
    return seen;
  }
  const walk = (id: string, next: (node: TeamTaskNode) => readonly string[]): void => {
    const stack = [id];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || seen.has(current)) {
        continue;
      }
      seen.add(current);
      const node = byId.get(current);
      if (node !== undefined) {
        stack.push(...next(node));
      }
    }
  };
  walk(workId, (node) => node.dependsOn);
  seen.delete(workId);
  walk(workId, (node) => node.dependents);
  return seen;
}
