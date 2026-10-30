/**
 * 工作项的**展示描述符**（硬切 C4，design §23.9）：转录里那张「任务列表」卡与活动面板里
 * 每一项的活动行，都由 owner 交出数据，平台通用渲染。
 *
 * 两类键控描述符：
 *
 *  - **清单卡**（键 `run:<运行标识>`）：一张卡装下这一轮建出来的那几项，条目带闭集标记、
 *    状态字、至多两枚标签（执行者在前、受阻原因在后）与焦点；卡头「任务列表 n/m」，还有没
 *    干完的就展开；**只有真有执行者在做时卡头才转**（见 `executing`），没人在做而仍有没干完的
 *    换静态清单图标，都收场了换对勾。同键后到者整张替换、位置取首帧（G2 / U6）。
 *  - **活动行**（键 `item:<工作项标识>`，`placement: 'activity'`）：只喂活动面板，不在转录里
 *    画卡。条目键与它相同，面板点那一行滚到清单卡里那一条。
 */
import type { DisplayItem, DisplayMark, ExtensionDisplay } from '@topos/core/extension';

import { STATUS_DISPLAY, assigneeTagOf, blockedReasonOf, plainMention } from './display-labels.js';
import type { WorkItemView, WorkViewStatus } from './wire/view.js';

export const TASK_LIST_TITLE = '任务列表';
export const WORK_ACTIVITY_KIND = '工作项';

/** 清单卡与活动行共用的条目键：平台按 (owner, key) 生成导航锚点。 */
export function workItemKeyOf(id: string): string {
  return `item:${id}`;
}

export function workCardKeyOf(runId: string): string {
  return `run:${runId}`;
}

/** 「做完了没有」：完成、失败、取消都算收场（卡头 n/m 的分子，与现状同一判据）。 */
const SETTLED: ReadonlySet<WorkViewStatus> = new Set(['done', 'failed', 'cancelled']);

/**
 * 「此刻真有执行者在做」（`topos-work-card-settled-state`，用户 2026-10-30 裁决）：只有进行中的项算，
 * 待办、受阻不算；后台作业的执行者是独立进程，不随运行结束；其余（本会话、用户）要本会话有活着的运行。
 * 派给能力块执行者的项开工即离开清单卡（`presenter.ts` 的 `representable`），轮不到这里。
 */
function executing(item: WorkItemView, live: boolean): boolean {
  return item.status === 'in_progress' && (item.assignee === 'job' || live);
}

/** 停在进行中却没人在做：静态待办图形 + 「已中断」。数据不改，模型下一轮看到的仍是进行中。 */
const INTERRUPTED = { mark: 'pending', label: '已中断' } as const;

/**
 * 一项此刻该画成什么（图形 + 状态字）。**清单卡条目与活动行共用这一份**（用户 2026-10-30 裁决 5）：
 * 活动面板是平台组件，只画这里写进活动摘要的 `status` / `statusLabel`，不自己推断。
 */
function itemShapeOf(
  item: WorkItemView,
  live: boolean,
): { readonly mark: DisplayMark; readonly label: string } {
  return item.status === 'in_progress' && !executing(item, live)
    ? INTERRUPTED
    : STATUS_DISPLAY[item.status];
}

function byIdOf(tree: readonly WorkItemView[]): ReadonlyMap<string, WorkItemView> {
  return new Map(tree.map((item) => [item.id, item]));
}

/**
 * 受阻那枚标签。等依赖时报**那一项的标题**（不报标识，标识是给模型看的不透明串）；
 * 查不到就退回原因本身，少说一句好过摆一串内部字符。
 */
function blockedTagOf(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
): string | undefined {
  if (item.status !== 'blocked' || item.blocked === undefined) {
    return undefined;
  }
  const fallback = blockedReasonOf(item.blocked.kind);
  if (item.blocked.kind !== 'awaiting-dependency' || item.blocked.ref === undefined) {
    return fallback;
  }
  const title = byId.get(item.blocked.ref)?.title;
  return title === undefined || title === '' ? fallback : `等待「${plainMention(title)}」`;
}

function tagsOf(item: WorkItemView, byId: ReadonlyMap<string, WorkItemView>): DisplayItem['tags'] {
  const assignee = assigneeTagOf(item.assignee);
  const blocked = blockedTagOf(item, byId);
  const tags = [
    ...(assignee === undefined ? [] : [assignee]),
    ...(blocked === undefined ? [] : [{ label: blocked, tone: 'amber' }]),
  ];
  return tags.length === 0 ? undefined : tags;
}

function cardItemOf(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
  focusId: string | undefined,
  live: boolean,
): DisplayItem {
  const shape = itemShapeOf(item, live);
  const tags = tagsOf(item, byId);
  return {
    label: item.title,
    mark: shape.mark,
    state: shape.label,
    ...(tags === undefined ? {} : { tags }),
    ...(focusId === item.id ? { focused: true } : {}),
    key: workItemKeyOf(item.id),
  };
}

/** 卡头三态：有人在做才转；没人在做而仍有没干完的用静态清单图标；都收场了对勾。 */
function headIconOf(busy: boolean, unsettled: boolean): string {
  if (busy) {
    return 'circle-notch';
  }
  return unsettled ? 'list-checks' : 'check';
}

/** 一张清单卡。条目按它们进这张卡的先后排（与现状「位置取首次出现」一致）。 */
export function workCardDisplayOf(input: {
  readonly runId: string;
  readonly items: readonly WorkItemView[];
  readonly tree: readonly WorkItemView[];
  readonly focusId?: string | undefined;
  /** 本会话此刻有没有活着的运行（缺省视为有：发卡多半发生在运行里）。 */
  readonly live?: boolean | undefined;
}): ExtensionDisplay {
  const byId = byIdOf(input.tree);
  const live = input.live ?? true;
  const settled = input.items.filter((item) => SETTLED.has(item.status)).length;
  const unsettled = settled < input.items.length;
  const busy = input.items.some((item) => executing(item, live));
  return {
    title: TASK_LIST_TITLE,
    icon: headIconOf(busy, unsettled),
    tone: 'green',
    state: `${String(settled)}/${String(input.items.length)}`,
    // 展开仍按「还有没干完的」：一张还挂着待办的卡新到达时不该默认收起。
    initiallyExpanded: unsettled,
    key: workCardKeyOf(input.runId),
    blocks: [
      {
        kind: 'items',
        items: input.items.map((item) => cardItemOf(item, byId, input.focusId, live)),
      },
    ],
  };
}

/**
 * 依赖那一行说的话（活动行的 `detail`）。**判据与运行时逐字同一套**：`done` 或被豁免才算
 * 满足，解析不到的前置算未满足；运行时说它卡着（`blocked.ref`）时至少还欠一条。前置都满足
 * 且不再受阻时不说——面板答的是「现在该做什么」。
 */
export function dependsDetailOf(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
): string | undefined {
  const satisfied = (id: string): boolean => {
    const dep = byId.get(id);
    return (
      dep !== undefined &&
      (dep.status === 'done' ||
        (dep.waivers ?? []).some((waiver) => waiver.constraint === 'awaiting-dependency'))
    );
  };
  const ref = item.blocked?.kind === 'awaiting-dependency' ? item.blocked.ref : undefined;
  const unmet = (item.dependsOn ?? []).filter((id) => !satisfied(id));
  const pending = Math.max(unmet.length, ref === undefined ? 0 : 1);
  if (pending === 0) {
    return undefined;
  }
  const waitingId = ref ?? unmet[0];
  const title = waitingId === undefined ? undefined : byId.get(waitingId)?.title;
  const waiting = title === undefined || title === '' ? undefined : plainMention(title);
  if (pending === 1) {
    return waiting === undefined ? '需先完成 1 项前置工作项' : `需先完成「${waiting}」`;
  }
  const counted = `需先完成 ${String(pending)} 项前置工作项`;
  return waiting === undefined ? counted : `${counted}，当前等待「${waiting}」`;
}

/** 面板里的那一行（`live` 同清单卡：本会话此刻有没有活着的运行）。终态的照样带活动摘要（总进度要数它），平台据终态把它移出面板。 */
export function workActivityDisplayOf(
  item: WorkItemView,
  tree: readonly WorkItemView[],
  live: boolean,
): ExtensionDisplay {
  const shape = itemShapeOf(item, live);
  const detail = dependsDetailOf(item, byIdOf(tree));
  // 「谁在干」那枚徽章：与清单卡条目的第一枚标签同一份措辞与色调；`self` 不标。
  const assignee = assigneeTagOf(item.assignee);
  return {
    title: item.title,
    icon: 'list-checks',
    tone: 'green',
    key: workItemKeyOf(item.id),
    placement: 'activity',
    correlation: { key: item.id },
    activity: {
      kindLabel: WORK_ACTIVITY_KIND,
      status: shape.mark,
      statusLabel: shape.label,
      ...(detail === undefined ? {} : { detail }),
      ...(assignee === undefined ? {} : { tags: [assignee] }),
    },
  };
}

/** 那一项已不在树上（或不该进面板）：同键再发一张不带活动摘要的，面板据此移除那一行。 */
export function workActivityGoneOf(id: string, title: string): ExtensionDisplay {
  return { title, key: workItemKeyOf(id), placement: 'activity' };
}
