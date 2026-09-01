/**
 * 团队活动面板的**派生层**（`topos-team-orchestration` D7 / D8）。
 *
 * ## 三个来源，各答各的一段
 *
 *  - **工作项树**（`WorkItemView[]`，`LiveState.workTrees[sessionId]`）：分母、状态、
 *    `dependsOn`、以及一期新上线的 `assigneeRef`（这一项派给了哪一位）。**名册能与树
 *    对起来，全靠最后那一栏**——在它上线之前，线上每一条成员项的 `assignee` 都是同一个
 *    常量，界面拿不到任何分组键。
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
import { taskToneOf, type AgentTone } from './agent-identity.js';
import { processState } from './process-names.js';
import { rosterOf, type SummonCard, type SummonPerson } from './summon-catalog.js';
import type { AvatarRef } from './avatar-source.js';
import type { WorkItemView, WorkViewStatus } from '@topos/core/protocol';

/**
 * 一项工作在面板上的**档位**。
 *
 * 与协议那六个状态是**多对一**：`failed` / `cancelled` 合成一档，因为面板答的是
 * 「现在该做什么」，而这两者对下一步的含义相同（这一项不会再往前走了）。它们在详情卡
 * 上仍然各说各的状态词（`statusLabel` 走 `processState`），不是把区别抹掉。
 */
export type TeamTaskPhase = 'active' | 'blocked' | 'pending' | 'done' | 'stopped';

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
 * 而这一档在进度条上必须与「未开始」分得开。代价是一条 `cancelled` 的**节点**是中性色、
 * 而它计入的那一段是暖色——如实记，不假装没有。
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
  readonly assigneeRef?: string | undefined;
  /** 前置。**只留树上解析得到的那些**——悬空标识画不出边，也不该画。 */
  readonly dependsOn: readonly string[];
  /** 后继。由前置导出，不另取一份。 */
  readonly dependents: readonly string[];
  /** 依赖图里的列号（最长路径）。**成环时有限收敛**，见 `depthsOf`。 */
  readonly depth: number;
  /** 点它该滚到转录哪一行（`data-dock-target`）。 */
  readonly anchorRowId: string;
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
   */
  | { readonly kind: 'stalled'; readonly task: TeamTaskRef }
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
 * 一位成员在名册上的**状态档**。七档，与 {@link TeamMemberActivity} 的七个 `kind`
 * 一一对应——**这个一一对应是有意的**：档位由活动那一支定，而活动那一支由工作项的
 * `phase` 定，中间不许再插一层映射。插了那一层就是这次那条 Critical 的成因：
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
 */
export type TeamMemberState =
  'working' | 'blocked' | 'stalled' | 'pending' | 'stopped' | 'settled' | 'idle';

export interface TeamMemberView {
  /** agent 名。**不上屏**（认得出人名时），只做 key 与分组。 */
  readonly id: string;
  readonly displayName: string;
  readonly profession?: string | undefined;
  readonly avatar?: AvatarRef | undefined;
  /**
   * 这一位**在不在名册上**。`false` 即 fail open 的那一档：树上有项指着他，而团队卡里
   * 没有这个人（换过成员表、或者一条跨会话的老项）。**照常显示，不吞**——吞掉的后果是
   * 分子分母对不上而屏幕上没有任何一处说得出为什么。
   */
  readonly known: boolean;
  readonly done: number;
  readonly total: number;
  readonly state: TeamMemberState;
  readonly activity: TeamMemberActivity;
  /** 分派给这一位的全部工作项，按树序。徽章上那一排短号。 */
  readonly assigned: readonly TeamTaskRef[];
  /** 点这张卡滚到转录哪一行。没有在跑的项时指着分派给他的第一项。 */
  readonly anchorRowId?: string | undefined;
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

function phaseOf(status: WorkViewStatus): TeamTaskPhase {
  return PHASE_OF[status] ?? 'pending';
}

/**
 * 这一项在转录里的锚点行标识。
 *
 * **派给成员的项指的是成员行**（`member::<成员名>::<工作项标识>`，形状归
 * `transcript-member.ts`）——`transcript-work.ts` 明写不再为成员项另建任务行，指到
 * `task-<id>` 上一定落空。没有执行者身份的才退回任务行。
 *
 * 找不到锚点不是错误：那一项可能还没开工、或者早已被转录的渲染窗口挤出去，
 * 三档降级链（`ActiveDock.tsx` 的 `navigateToDockTarget`）会给出一条看得见的反馈。
 */
function anchorRowIdOf(item: WorkItemView): string {
  const ref = item.assigneeRef;
  return ref === undefined || ref === '' ? `task-${item.id}` : `member::${ref}::${item.id}`;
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
  return tree.map((item, index) => {
    const phase = phaseOf(item.status);
    return {
      workId: item.id,
      // 树序即落盘顺序：新项追加在末尾，因此已有项的号不变（D8）。
      code: `t${index + 1}`,
      title: item.title,
      phase,
      tone: taskToneOf(item.status),
      status: item.status,
      statusLabel: processState(item.status),
      ...(item.assigneeRef === undefined ? {} : { assigneeRef: item.assigneeRef }),
      dependsOn: deps.get(item.id) ?? [],
      dependents: dependents.get(item.id) ?? [],
      depth: depths.get(item.id) ?? 0,
      anchorRowId: anchorRowIdOf(item),
    };
  });
}

/**
 * 一位成员此刻在做什么。**先看在跑的，再看被挡的，最后才看还没开始的**——这个顺序就是
 * 「现在该做什么」这句话的答案顺序。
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
  const blocked = mine.find((node) => node.phase === 'blocked');
  if (blocked !== undefined) {
    const blockerId = blocked.dependsOn.find((id) => byId.get(id)?.phase !== 'done');
    const blocker = blockerId === undefined ? undefined : byId.get(blockerId);
    if (blocker !== undefined) {
      const owner = blocker.assigneeRef === undefined ? undefined : nameOf.get(blocker.assigneeRef);
      return {
        kind: 'awaiting',
        task: refOf(blocked),
        blocker: refOf(blocker),
        ...(owner === undefined ? {} : { blockerOwner: owner }),
      };
    }
    /*
     * 运行时说它卡着，而本端这份树说不出卡在谁身上——**受阻的另外三种原因，加上前置
     * 指到树外那一种**。它**不是 `ready`**：合用那个 `kind` 会让档位落到「未开始」，
     * 而这一项恰恰是卡住的那一条（整段理由在 `stalled` 那一支的注释里）。
     */
    return { kind: 'stalled', task: refOf(blocked) };
  }
  const pending = mine.find((node) => node.phase === 'pending');
  if (pending !== undefined) {
    return { kind: 'ready', task: refOf(pending) };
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
  const anchorSource =
    activity.kind === 'executing' || activity.kind === 'awaiting' || activity.kind === 'ready'
      ? byId.get(activity.task.workId)
      : mine[0];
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
    ...(anchorSource === undefined ? {} : { anchorRowId: anchorSource.anchorRowId }),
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

function hintOf(nodes: readonly TeamTaskNode[]): TeamHint | undefined {
  if (nodes.length === 0) {
    return undefined;
  }
  const blocked = nodes.filter((node) => node.phase === 'blocked');
  const active = nodes.filter((node) => node.phase === 'active');
  const pending = nodes.filter((node) => node.phase === 'pending');
  const first = blocked[0];
  if (first !== undefined) {
    return {
      kind: 'blocked',
      task: refOf(first),
      others: blocked.length - 1,
      movable: active.length + pending.length,
    };
  }
  if (active.length > 0) {
    return { kind: 'running', count: active.length };
  }
  return pending.length > 0 ? { kind: 'idle', count: pending.length } : { kind: 'settled' };
}

function leaderViewOf(
  card: SummonCard,
  lead: SummonPerson | undefined,
  nodes: readonly TeamTaskNode[],
): TeamLeaderView {
  const assignedNodes = nodes.filter(
    (node) => node.assigneeRef !== undefined && node.assigneeRef !== '',
  );
  const assignees = new Set(assignedNodes.map((node) => node.assigneeRef));
  const working = new Set(
    assignedNodes.filter((node) => node.phase === 'active').map((node) => node.assigneeRef),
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
  const strays = [
    ...new Set(
      nodes
        .map((node) => node.assigneeRef)
        .filter((ref): ref is string => ref !== undefined && ref !== '' && !knownIds.has(ref)),
    ),
  ];
  const nameOf = new Map<string, string>([
    ...roster.map((person) => [person.id, displayNameOf(person)] as const),
    ...strays.map((id) => [id, id] as const),
  ]);
  const hint = hintOf(nodes);
  const minesOf = (id: string) => nodes.filter((node) => node.assigneeRef === id);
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
    ...strays.map((id) => memberViewOf({ id, displayName: id }, false, minesOf(id), byId, nameOf)),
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
