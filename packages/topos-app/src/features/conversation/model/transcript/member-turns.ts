/**
 * **一位成员在转录里只画一次**：把它那一段执行流从顶层摘下来，交给名册上那张卡。
 *
 * ## 为什么会有两份
 *
 * 同一位成员此刻有两个出口，互不知情：
 *
 *  1. `member.started` / `member.status` / `member.report` 三帧 → `kind: 'member'` 的行
 *     → `groupMembers` 并成黑板卡上的一张名册卡（他是谁、到哪一步、得出了什么）；
 *  2. 成员派活按 `delivery: 'conversation'` 落进团长对话流的执行帧（`member-external-delegate.ts`）
 *     → 这些行带着 `speaker`，`groupTurns` 按 `(speaker, runId)` 把它们切成一个**顶层段**
 *     （他在哪个目录、此刻在干什么）。
 *
 * 两段都不完整，读者得自己把它们拼起来：名字两遍、运行方式两遍、状态两遍（一处写
 * 「运行中」一处写「执行中」），而目录只在后者、结论只在前者。裁决见
 * `openspec/changes/topos-team-external-convergence/design.md` 的 D10。
 *
 * ## 判据是「有没有落点」，不是「是不是历史回放」
 *
 * 成员的身份三帧是**纯帧、不落盘**（实测团长会话里 `member.*` 各 0 条），而执行帧落了盘
 * （9195 条）——重开会话时名册卡不在场，执行段照样回来。那时这一段**不许消失**：它退回
 * 顶层段自己画（D14）。
 *
 * 按落点判而不是按"是不是回放"判，续传、乱序、名字对不上都盖得住；按回放判只盖得住
 * 其中一种，而另外几种会静默丢内容。
 */
import { workItemIdOfRow } from '@/features/conversation/model/transcript/transcript-member.js';
import type {
  GuiRow,
  TranscriptBlock,
} from '@/features/conversation/model/transcript/transcript-types.js';

/** 这一段执行流挂在谁名下、在哪个目录里跑的。 */
export interface MemberTurn {
  /** 吸附过来的那些行，按到达顺序。 */
  readonly rows: readonly GuiRow[];
  /**
   * 在哪个目录里干的。**只有任务表说得出**（`ExternalTaskView.directory.project`），
   * 成员行自己没有这一格；查不到就不写，界面据此少摆一格而不是编一个。
   */
  readonly project?: string | undefined;
}

export interface MemberTurnSplit {
  /** 摘掉已吸附那几段之后的块序列。顺序、其余各块**一格未动**。 */
  readonly blocks: readonly TranscriptBlock[];
  /** 成员名 → 它那一段执行流。名册卡按成员名取。 */
  readonly turns: ReadonlyMap<string, MemberTurn>;
  /**
   * **整条转录里有主的那些工作项**（不只是某一张卡上的）。黑板的留言区按它决定哪些
   * 留言还没有别处说过（`design.md` D13）。
   *
   * 为什么要全量而不是每张卡各算各的：一次会话可以派好几拨人，每拨一张卡。只按本卡
   * 的名册判，第二张卡会把第一拨人的主题当成"无主"画出来——而主题就是**工作项标识**，
   * 那是写给模型看的不透明串，屏幕上一个字符都不该出现
   * （`rules/ux-design-principles.md` §5.1）。那条结论此刻还在第一张卡上摆着。
   */
  readonly ownedWorkItems: ReadonlySet<string>;
}

/**
 * 这一段属于哪位成员、在哪个目录——由上层查任务表给出（`ExternalExecutionLookup`）。
 * 转录只认自己手上的行，"这一轮属于哪个外部任务"住在外部 Agent 那一侧。
 */
export type MemberTurnLookup = (runId: string) =>
  | {
      readonly member?: string | undefined;
      readonly project?: string | undefined;
    }
  | undefined;

/**
 * 这一块属于哪位成员、在哪个目录。**说不出成员名就不是成员段**——`@` 出来的那一位、
 * 团长自己那一段都走这一档，它们不从属于任何人。
 */
function memberMetaOf(
  block: TranscriptBlock,
  lookup: MemberTurnLookup,
): { member: string; project?: string | undefined } | undefined {
  if (block.kind !== 'assistant') {
    return undefined;
  }
  const row = block.rows.find((entry) => entry.speaker !== undefined);
  if (row?.speaker === undefined) {
    return undefined;
  }
  const meta = lookup(row.runId ?? '');
  const member = meta?.member;
  return member === undefined ? undefined : { member, project: meta?.project };
}

/**
 * 名册上此刻有哪几位、他们各自领的是哪条工作项。
 *
 * **落点集合**——只有名字对得上的那一段才吸得走；工作项那一份给黑板的留言区用
 * （`MemberTurnSplit.ownedWorkItems`）。一趟扫出两样，不扫两遍。
 *
 * 取的是整份块序列，不是"前面那几块"：起手帧与执行帧谁先到没有保证（续传时消费者
 * 真的会先看到执行帧），按前后判会在乱序那一次静默把段丢在原地。
 */
function anchorsOf(blocks: readonly TranscriptBlock[]): {
  names: ReadonlySet<string>;
  workItems: ReadonlySet<string>;
  /** 名册上出现过不止一张卡的那几位。**他们的执行流一段都不吸**（见 `splitMemberTurns`）。 */
  repeated: ReadonlySet<string>;
} {
  const names = new Set<string>();
  const repeated = new Set<string>();
  const workItems = new Set<string>();
  for (const block of blocks) {
    if (block.kind !== 'assistant') {
      continue;
    }
    for (const row of block.rows) {
      if (row.kind !== 'member') {
        continue;
      }
      if (row.name !== undefined && row.name !== '') {
        if (names.has(row.name)) {
          repeated.add(row.name);
        }
        names.add(row.name);
      }
      const workItemId = workItemIdOfRow(row.id);
      if (workItemId !== undefined) {
        workItems.add(workItemId);
      }
    }
  }
  return { names, workItems, repeated };
}

/**
 * 把成员的执行段从顶层摘下来。
 *
 * 同一位成员可能有**好几段**（团长追加了指令、任务分了几轮），它们按原顺序接成一条流：
 * 名册卡上那条导轨读的就是这个数组。
 */
export function splitMemberTurns(
  blocks: readonly TranscriptBlock[],
  lookup: MemberTurnLookup | undefined,
): MemberTurnSplit {
  const anchored = anchorsOf(blocks);
  if (lookup === undefined) {
    return { blocks, turns: new Map(), ownedWorkItems: anchored.workItems };
  }
  const turns = new Map<string, MemberTurn>();
  const kept: TranscriptBlock[] = [];
  for (const block of blocks) {
    const meta = memberMetaOf(block, lookup);
    /*
     * **同一位成员在名册上有两张卡时，一段都不吸。**
     *
     * 吸附的键只有成员名——任务表答得出"这一段属于谁"，答不出"属于他领的哪一条工作项"
     * （`ExternalTaskView` 上没有工作项标识）。于是一次会话里同一个人被派两拨时，
     * 两张卡会各画一遍同一条流、还互相串台：那恰恰是这次改动要消灭的毛病本身
     * （独立评审实测：`cards=2`、两张卡的导轨都是同一批行）。
     *
     * 分不出就**整体退回顶层自己画**（与 D14 同一条处置）：屏幕上仍然是一位成员一份
     * 执行流，只是那一份不在卡里。宁可退回旧形态，也不能画错。
     * 要让多拨也进卡，得让任务表带上工作项标识——记在 `tasks.md` 的已知口子里。
     */
    if (
      meta === undefined ||
      !anchored.names.has(meta.member) ||
      anchored.repeated.has(meta.member) ||
      block.kind !== 'assistant'
    ) {
      kept.push(block);
      continue;
    }
    const previous = turns.get(meta.member);
    /*
     * 目录取**第一段说得出的那个**：同一位成员的几段跑在同一个任务上，目录按定义相同；
     * 真出现不同的那一次，先到的那个是这张卡此刻已经摆着的值——换来换去只会让屏幕上
     * 的目录随着新帧到达跳动。
     */
    const project = previous?.project ?? meta.project;
    turns.set(meta.member, {
      rows: [...(previous?.rows ?? []), ...block.rows],
      ...(project === undefined ? {} : { project }),
    });
  }
  return { blocks: kept, turns, ownedWorkItems: anchored.workItems };
}
