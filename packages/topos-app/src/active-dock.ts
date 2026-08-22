/**
 * 活跃条目浮坞的数据层。**内容是派生，不是第二份状态**（design.md D1）：
 * 面板要显示什么，一律从当前会话的 `TranscriptState.rows` 现算，不另起一份聚合
 * store、不另订阅一遍帧。切会话时换一份 rows，面板自然跟着换；新会话没有行，
 * 面板自然没有条目——这条不靠"切会话时记得清空"，靠派生天然成立。
 */
import { processTitle } from './agent-identity.js';
import { isDoneStatus, processState } from './process-names.js';
import type { GuiRow, GuiRowKind } from './transcript-model.js';

/** 会被面板收录的四类行。其余的（`artifact`、`tool`、`text`……）一律不收。 */
type ActiveDockKind = 'task' | 'subagent' | 'member' | 'workflow';

/**
 * 面板一行需要的东西。**不含卡片正文**——面板是导航器，不是第二份渲染
 * （design.md D4）：工作项树、团队名册、黑板一个字都不在这里。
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
   * 原样带上协议的执行者分类（`self` / `job` / `subagent` / `member` / `user`）。
   * 派生层只负责不把它弄丢；该不该标、标成哪句话由面板自己判断
   * （`process-names.ts` 的 `assigneeLabelOf`）。
   */
  readonly assignee?: string | undefined;
  /**
   * 原样透传 `GuiRow.name` / `GuiRow.expert`。**面板不显示这两个字段**，只喂给
   * `agent-identity.ts` 的 `processIdentityOf` 去算图标与色调——转录卡片对同一行
   * 用的是同一个函数、同一份输入，面板因此拿到与卡片一致的身份（design.md D5：
   * 「面板与卡片说的是同一件事」）。
   *
   * 此前 `DockItem` 刻意不带这两个字段，面板按 `kind` 取一档固定身份（一个
   * `kind` 一种颜色）。后果是同一位「调研员」子代理在卡片上是按专家算出的颜色，
   * 在面板上是按 `kind` 固定的另一种颜色；两位不同的团队成员在卡片上各有各的
   * 颜色，在面板上却挤成同一种——面板与卡片对同一行给出了两份身份（review
   * 实测过）。带上这两个字段、面板改调 `processIdentityOf`，这条口子才补上。
   */
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
}

const ACTIVE_DOCK_KINDS: ReadonlySet<GuiRowKind> = new Set<GuiRowKind>([
  'task',
  'subagent',
  'member',
  'workflow',
]);

function isActiveDockKind(kind: GuiRowKind): kind is ActiveDockKind {
  return ACTIVE_DOCK_KINDS.has(kind);
}

/**
 * 一行进不进面板，两条都要成立：`kind` 属于活跃四类，且 `status` 不是终态。
 *
 * 终态判定复用 `process-names.ts` 的 `isDoneStatus`，不另写一份状态表——那份已经把
 * `done|completed`、`failed`、`interrupted`（以及成员那一侧的 `cancelled`）归好了档，
 * 另抄一份的话 core 哪天多一种状态，两处会给出不同答案。`status` 缺席时
 * `isDoneStatus` 本就判"不是终态"，因此缺席的行天然进面板，不必再写一条特例。
 */
function isActiveDockRow(row: GuiRow): row is GuiRow & { kind: ActiveDockKind } {
  return isActiveDockKind(row.kind) && !isDoneStatus(row.status);
}

function dockItemOf(row: GuiRow & { kind: ActiveDockKind }): DockItem {
  return {
    rowId: row.id,
    kind: row.kind,
    title: processTitle(row),
    ...(row.status === undefined ? {} : { statusLabel: processState(row.status) }),
    ...(row.assignee === undefined ? {} : { assignee: row.assignee }),
    ...(row.name === undefined ? {} : { name: row.name }),
    ...(row.expert === undefined ? {} : { expert: row.expert }),
  };
}

/**
 * 活跃条目浮坞的全部条目。**纯函数**：同一份 `rows` 永远算出同一份结果，
 * 顺序与 rows 中出现的顺序一致。
 */
export function activeDockItemsOf(rows: readonly GuiRow[]): readonly DockItem[] {
  return rows.filter(isActiveDockRow).map(dockItemOf);
}
