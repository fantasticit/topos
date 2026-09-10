/**
 * 工作项 → 任务行的投影。**从 `transcript-model.ts` 分出来**：那份文件到了有效行上限，
 * 而工作项自成一块（增量、基线、焦点三种帧）。
 */
import { workItemIdOfRow } from '@/features/conversation/model/transcript/transcript-member.js';
import {
  asObjects,
  upsertNamed,
} from '@/features/conversation/model/transcript/transcript-rows.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 基线帧（`reset`）是**对齐**，不是"这一轮发生的事"。
 *
 * 每次运行都新建一个发布器（`publishingWorkStore`），那一轮第一次读写工作项就会发一帧
 * 基线——它说的是「这一轮开始前树上是什么样」（`composition/work-publish.ts`），内容是
 * 本会话流碰过的**全部**项，外加所有工作区作用域的项（跨会话可见）。
 *
 * 于是它有两条纪律：
 *
 *  1. **不在新集合里的项消失**——那才是"忘掉你手里的"，是基线唯一说得出而增量说不出
 *     的那句话；
 *  2. **没见过的项不建行**。工作项树是**状态**，本来就跨轮次、跨会话存在；把它画进
 *     流水，用户看到的就是「新的对话里展示着别处没做完的任务」（实测原话）。这一轮
 *     真正新增的项一定以 `added` 增量到达，一条不漏。
 *
 * 仍在的项**留在原位**，内容由 `added` 逐条对齐更新。
 */
function resetRows(rows: readonly GuiRow[], event: Record<string, unknown>): GuiRow[] {
  const keep = new Set(
    asObjects(event.added)
      .map((item) => (typeof item.id === 'string' ? `task-${item.id}` : ''))
      .filter((id) => id !== ''),
  );
  return rows.filter((row) => row.kind !== 'task' || keep.has(row.id));
}

/**
 * 这几档执行者**在转录里已经有自己的卡**：成员走 `member::<成员名>::<workId>` 行
 * （`transcript-member.ts`），子代理走 `subagent-<workId>` 行（`transcript-subagent.ts`）。
 *
 * 再给同一项建一条 `task-<workId>` 行，屏幕上就是**同一件事两张卡**——而两张卡的状态
 * 来自不同的事件、更新时机不同步（树报 `in_progress`、成员报告报 `completed`），
 * 于是一张写着「进行中」、另一张写着「已完成」（用户实测的那一幕）。
 *
 * **判据是 `assignee`，与面板那一侧逐字同一套**（`active-dock.ts` 的 `ASSIGNEE_KINDS`
 * 把同样这四个键分流到 `member` / `subagent` 两档，一项只出一行）。同一件事在两处
 * 若用两套规矩，屏幕上迟早又分岔。
 *
 * **两套键都要认**：运行时把这两支执行者改成了带命名空间的信封，线上取的是派发键
 * （`topos.team.member` / `topos.subagent`）；改造之前落盘的项重放出来仍是裸值。
 * 少了裸值那一半，老项会掉回「另建一行」那一档，而两处都不报错。
 *
 * **认不出的一律留着**（`self` / `job` / `user`、以及压根没写这个字段的老项）：
 * 那几档没有第二张卡代表它们，砍掉就是让它们从转录里整个消失。多一张卡只是重复，
 * 少一张卡是丢信息——这一格上 fail open 才是对的。
 */
const REPRESENTED_BY_OWN_CARD: ReadonlySet<string> = new Set([
  'topos.team.member',
  'member',
  'topos.subagent',
  'subagent',
]);

/**
 * 这一项**此刻**有没有自己的那张卡。
 *
 * **判据不能只看 `assignee`。** 那两支执行者的卡是被 `member.started` /
 * `subagent.started` 建出来的，而这两帧要等前置就绪才发——一条卡在依赖上的成员项
 * 永远等不到它。只看执行者的话，那一项的任务行被撤掉、成员卡又从不到场，它就从
 * 对话记录里整个消失了（实测：一帧 `status: 'blocked'` 的成员项喂进来，`rows` 零行；
 * 面板那一侧随即也点不动它，因为锚点指着一行不存在的 `task-<id>`）。
 *
 * 所以问的是**确实已经有一张它自己的卡**：有就让位，没有就先由任务行替它站着。
 * 那张卡随后到达时，由 `withoutTaskRowOf` 把任务行撤掉（见那个函数），两头合起来
 * 才是完整的「一件事一张卡」。
 */
function representedByOwnCard(rows: readonly GuiRow[], item: Record<string, unknown>): boolean {
  if (typeof item.assignee !== 'string' || !REPRESENTED_BY_OWN_CARD.has(item.assignee)) {
    return false;
  }
  const id = item.id;
  return (
    typeof id === 'string' && rows.some((row) => row.kind !== 'task' && representsWork(row, id))
  );
}

/**
 * **「一件事一张卡」的另一半：那张卡到场时，撤掉替它站着的任务行。**
 *
 * 成员 / 子代理的卡多半比工作项晚到（起手帧要等前置就绪），那一段时间里任务行是这一项
 * 在屏幕上唯一的样子，正确得很。真正的重复发生在**卡随后到达**的那一帧：两行同时在，
 * 状态来自不同的事件、更新时机不同步（树报 `in_progress`、成员报告报 `completed`），
 * 于是一张写着「进行中」、另一张写着「已完成」——用户实测的那一幕。
 *
 * **挂在 `applyFrame` 的派发处**（`transcript-model.ts`）而不是成员 / 子代理各自那份
 * 文件里：这条规矩横跨两个投影，写进其中任何一个都是让一方去删另一方的行。
 *
 * 认不出标识（缺席、空串、非字符串）就原样返回：那时没有可撤的目标，宁可多一张卡。
 */
export function withoutTaskRowOf(state: TranscriptState, workId: unknown): TranscriptState {
  if (typeof workId !== 'string' || workId === '') {
    return state;
  }
  return { ...state, rows: dropTaskRow(state.rows, workId) };
}

function dropTaskRow(rows: readonly GuiRow[], workId: string): GuiRow[] {
  const id = `task-${workId}`;
  return rows.filter((row) => row.kind !== 'task' || row.id !== id);
}

/**
 * 撤掉这一项的任务行。
 *
 * **不是只为了对称。** 一项建出来时可以是 `self`、随后才被指派出去（`changed` 那一支
 * 真实会发生），那时早先建的那一行还在屏幕上，与成员卡并排——只在建行那一步判执行者
 * 挡不住它。
 */
function withoutTaskRow(rows: readonly GuiRow[], item: Record<string, unknown>): GuiRow[] {
  return typeof item.id === 'string' ? dropTaskRow(rows, item.id) : [...rows];
}

/** 一条增量落进行里。**`added` 与 `changed` 走同一条**：改派的答案不该分两处写。 */
function applyItem(
  rows: readonly GuiRow[],
  item: Record<string, unknown>,
  ctx: { readonly seq: number; readonly runId?: string | undefined; readonly aligning: boolean },
): GuiRow[] {
  if (
    typeof item.id === 'string' &&
    item.id.startsWith('external-agents-') &&
    item.assignee === 'self'
  ) {
    return withoutTaskRow(rows, item);
  }
  if (representedByOwnCard(rows, item)) {
    return withoutTaskRow(rows, item);
  }
  const row = taskRowOf(item, ctx.seq);
  if (ctx.aligning && !rows.some((existing) => existing.id === row?.id)) {
    return [...rows];
  }
  return upsertNamed(rows, row, ctx.runId);
}

export function applyWorkDelta(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId?: string,
): TranscriptState {
  const aligning = event.reset === true;
  let rows = aligning ? resetRows(state.rows, event) : [...state.rows];
  for (const item of asObjects(event.added)) {
    rows = applyItem(rows, item, { seq, runId, aligning });
  }
  for (const item of asObjects(event.changed)) {
    rows = applyItem(rows, item, { seq, runId, aligning: false });
  }
  const removed = new Set(
    (Array.isArray(event.removed) ? event.removed : []).filter(
      (id): id is string => typeof id === 'string',
    ),
  );
  if (removed.size > 0) {
    rows = rows.filter((row) => row.kind !== 'task' || !removed.has(row.id.slice('task-'.length)));
  }
  return { rows, lastSeq: seq, seen };
}

export function applyWorkFocus(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
): TranscriptState {
  const focusId = typeof event.id === 'string' ? event.id : '';
  const rows = state.rows
    .filter((row) => row.kind !== 'workflow')
    .map((row) => {
      if (row.kind !== 'task') {
        return row;
      }
      return {
        ...row,
        focused: focusId !== '' && row.id === `task-${focusId}`,
      };
    });
  return { rows, lastSeq: seq, seen };
}

/**
 * 树上某一项，在转录里由**哪一行**代表。
 *
 * 三种形状，因为它们本来就是同一件事的三个投影：`task-<workId>`（本文件）、
 * `member::<成员名>::<workId>`（`transcript-member.ts`，拆法由那份文件自己出）、
 * `subagent-<workId>`——子代理的工作项标识就是它自己的标识
 * （`plugin-subagent/registry.ts` 的 `item.id = spec.id`）。
 *
 * **这份判据与 `active-dock.ts` 的 `workIdOfRow` 说的是同一件事**（那一侧按同样这
 * 三种形状把两个来源对齐，一项只出一行）。两处都改成从对方 import 会把面板与转录
 * 拴死在一起，因此维持各自一份；成员那一种形状**两处都不自己拆字符串**，一律走
 * `workItemIdOfRow`，那是最容易悄悄对不上的一种。
 */
function representsWork(row: GuiRow, workId: string): boolean {
  if (row.kind === 'task') {
    return row.id === `task-${workId}`;
  }
  if (row.kind === 'member') {
    return workItemIdOfRow(row.id) === workId;
  }
  if (row.kind === 'subagent') {
    return row.id === `subagent-${workId}`;
  }
  return false;
}

/**
 * 工作项标识 → **给人看的标题**，供工具卡的摘要回查（`transcript-model.ts`）。
 *
 * **不能只找任务行**。派给成员 / 子代理的项已经不建任务行了（见
 * `REPRESENTED_BY_OWN_CARD`），只认 `task-` 的话，一次 `work_update` 的摘要会退回
 * `tool-input.ts` 那条"查不到就退回标识"的兜底，屏幕上出现「wi-9f3c21 → 已完成」
 * ——一行里没有一个字是给用户的，而这正是本仓已经修过两次的那个毛病
 * （`rules/user-facing-copy.md`：不许把内部标识当名词抛给用户）。
 *
 * 查不到仍然返回 `undefined`：那是"这一刻还没建出那一行"，由调用方决定怎么降级。
 *
 * **`workTitle` 优先于 `preview`，不是可有可无的择优。** 成员 / 子代理卡的 `preview`
 * 收到报告之后就换成结论了，那时读它拿到的是整段结论而不是标题——实测取到
 * `"结论：三条，其一……其二……其三……"`，而这个函数的两个消费者（工具卡摘要、清单卡的
 * 受阻标签）会把它原样印到屏幕上。任务行没有 `workTitle`，落回 `preview` 正是它的标题。
 */
export function workTitleOf(rows: readonly GuiRow[], workId: string): string | undefined {
  const row = rows.find((one) => representsWork(one, workId));
  return row?.workTitle ?? row?.preview;
}

function taskRowOf(item: Record<string, unknown>, seq: number): GuiRow | undefined {
  if (typeof item.id !== 'string' || typeof item.title !== 'string') {
    return undefined;
  }
  const status = typeof item.status === 'string' ? item.status : undefined;
  const done = status === 'done' || status === 'failed' || status === 'cancelled';
  const blocked = typeof item.blocked === 'object' && item.blocked !== null ? item.blocked : {};
  const { kind: blockedKind, ref: blockedRef } = blocked as { kind?: unknown; ref?: unknown };
  return {
    id: `task-${item.id}`,
    kind: 'task',
    seq,
    frozen: done,
    preview: item.title,
    ...(typeof item.detail === 'string' ? { text: item.detail } : {}),
    ...(status === undefined ? {} : { status }),
    // 协议已经把这几样发过来了，投影里丢掉它们，界面就再也拿不回来。
    ...(typeof item.assignee === 'string' ? { assignee: item.assignee } : {}),
    ...(typeof item.parentId === 'string' ? { parentId: item.parentId } : {}),
    ...(typeof blockedKind === 'string' ? { blockedKind } : {}),
    /*
     * `kind` 与 `ref` 一起取：前者答"为什么停着"，后者答"停在谁身上"。只取前者的
     * 后果是一条「等待依赖」的项在界面上说不出该去推树上的哪一项——而 workId 早就
     * 在线上（`publish.ts` 的 `blockedViewOf` 把四档受阻各自拍平成 `{kind, ref}`），
     * 纯粹是丢在这一行。见 `openspec/changes/topos-team-activity/design.md` D3。
     */
    ...(typeof blockedRef === 'string' ? { blockedRef } : {}),
  };
}
