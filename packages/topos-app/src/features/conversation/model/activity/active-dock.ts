/**
 * 活动面板的数据层：对「带 `activity` 的最新键控描述符」做**通用投影**（U7，design §23.9
 * S-APP-08）。平台不认识工作项、子代理、团队成员三类——行的标题、类别词、状态、进度与说明
 * 全部来自插件交出的描述符，平台只做五件事：
 *
 *  1. **排序**：一张平铺列表，按每个 (owner, key) 首帧先后排（转录里那一行的位置），后续帧
 *     原位替换；跨插件交错，不按插件分组、不置顶受阻行；
 *  2. **跨插件去重**：多个插件的活动带相同 `correlation.key` 时只留**依赖方**那一行（方向取
 *     平台已知的插件依赖图，有向可达才合并），位置取被合并各行中最早的首帧；**两插件间无依赖
 *     关系时两行都保留**——否则一个插件可以借撞键藏掉另一个插件的行（安全约束）；
 *  3. **离开面板**：最新描述符不再带 `activity`、状态是终态（`done | failed | stopped`）、
 *     所属插件停用；
 *  4. **总进度**：按本会话全部活动条目的 `status` 汇总，分子是 `done` 的条目数、分母是条目
 *     总数（去重后计；已因终态离开面板的仍计入；停用插件的移出），不归任何插件；
 *  5. **上限**：每个插件最多 12 行（按首帧先后），超出的不画、只报数。
 *
 * 子代理与团队成员两类在迁成描述符之前仍由 `active-dock-legacy.ts` 从转录行与工作项树算出
 * （C5 / C6 删除），并入同一张列表。
 */
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { activityAnchorOf } from '@/features/conversation/model/activity/activity-anchor.js';
import type { AgentIconKey, AgentTone } from '@/shared/lib/agent-identity.js';
import {
  TERMINAL_MARKS,
  type Clipped,
  type DisplayMark,
  type PresentationActivity,
  type PresentationProgress,
} from '@/shared/lib/presentation-activity.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

import {
  legacyDockItemsOf,
  workIdOfRow,
  type DockDepends,
  type LegacyDockItem,
} from './active-dock-legacy.js';

export { workIdOfRow, type DockDepends };

/** 每个插件在面板上最多几行。 */
export const DOCK_PER_OWNER_LIMIT = 12;

/** 插件之间的依赖图与停用态。平台从目录读，不认插件 id 的语义。 */
export interface DockPlugins {
  /** `dependent` 是否（传递地）依赖 `dependency`。 */
  readonly dependsOn: (dependent: string, dependency: string) => boolean;
  readonly disabled: (owner: string) => boolean;
}

export const NO_DOCK_PLUGINS: DockPlugins = {
  dependsOn: () => false,
  disabled: () => false,
};

/** 一行通用活动（来自插件描述符）。 */
export interface GenericDockItem {
  readonly kind: 'activity';
  readonly owner: string;
  /** 导航锚点：平台按 (owner, key) 生成。 */
  readonly rowId: string;
  readonly title: string;
  readonly kindLabel: Clipped;
  readonly status?: DisplayMark | undefined;
  readonly statusLabel?: Clipped | undefined;
  readonly progress?: PresentationProgress | undefined;
  readonly detail?: string | undefined;
  readonly tags: PresentationActivity['tags'];
  readonly avatarSeed?: string | undefined;
  readonly icon: AgentIconKey;
  readonly tone: AgentTone;
}

export type DockItem = GenericDockItem | LegacyDockItem;

export interface DockProgress {
  readonly done: number;
  readonly total: number;
}

export interface DockOverflow {
  readonly owner: string;
  readonly count: number;
}

export interface DockView {
  readonly items: readonly DockItem[];
  readonly progress: DockProgress;
  /** 超出每插件上限、未画出来的那几项（按插件报数）。 */
  readonly overflow: readonly DockOverflow[];
}

interface Candidate {
  readonly item: DockItem;
  readonly index: number;
  readonly owner: string | undefined;
  readonly correlation: string | undefined;
  /** 这一行此刻还该不该留在面板上（终态即离开）。 */
  readonly open: boolean;
  /** 计不计进总进度、算不算完成。`undefined` 即没有状态可数。 */
  readonly counted: 'done' | 'open' | undefined;
}

/** 计进总进度的口径：`done` 计分子，其余有状态的只计分母，没有状态的不计。 */
function countedOf(status: string | undefined): Candidate['counted'] {
  if (status === undefined) {
    return undefined;
  }
  return status === 'done' ? 'done' : 'open';
}

function genericCandidates(rows: readonly GuiRow[]): readonly Candidate[] {
  return rows.flatMap((row, index) => {
    const view = row.view;
    const owner = row.pluginOwner;
    const activity = view?.activity;
    if (
      row.kind !== 'view' ||
      owner === undefined ||
      view === undefined ||
      activity === undefined
    ) {
      return [];
    }
    const status = activity.status;
    const item: GenericDockItem = {
      kind: 'activity',
      owner,
      rowId: activityAnchorOf(owner, row.viewKey ?? row.id),
      title: view.title,
      kindLabel: activity.kindLabel,
      tags: activity.tags,
      ...(status === undefined ? {} : { status }),
      ...(activity.statusLabel === undefined ? {} : { statusLabel: activity.statusLabel }),
      ...(activity.progress === undefined ? {} : { progress: activity.progress }),
      ...(activity.detail === undefined ? {} : { detail: activity.detail }),
      ...(view.avatarSeed === undefined ? {} : { avatarSeed: view.avatarSeed }),
      icon: view.icon,
      tone: view.tone,
    };
    return [
      {
        item,
        index,
        owner,
        correlation: view.correlationKey,
        open: status === undefined || !TERMINAL_MARKS.has(status),
        counted: countedOf(status),
      },
    ];
  });
}

function legacyCandidates(
  rows: readonly GuiRow[],
  tree: readonly WorkItemView[],
): readonly Candidate[] {
  return legacyDockItemsOf(rows, tree).map(({ item, index, done }) => ({
    item,
    index,
    owner: undefined,
    correlation: item.workId,
    open: !done,
    counted: countedOf(item.status),
  }));
}

/**
 * 同一个关联键下留谁。过渡期的子代理 / 成员行（`owner` 缺席）一律留下；通用行之间只在依赖图上
 * 有向可达时合并、留依赖方；互不依赖的两行都保留。
 */
function survivorsOf(group: readonly Candidate[], plugins: DockPlugins): readonly Candidate[] {
  if (group.some((one) => one.owner === undefined)) {
    return group.filter((one) => one.owner === undefined).slice(0, 1);
  }
  return group.filter(
    (one) =>
      !group.some(
        (other) =>
          other.owner !== one.owner &&
          other.owner !== undefined &&
          one.owner !== undefined &&
          plugins.dependsOn(other.owner, one.owner),
      ),
  );
}

interface Merged {
  readonly candidate: Candidate;
  /** 被合并各行中最早的首帧。 */
  readonly position: number;
  /** 合并掉了别的行（过渡期行据此才计进总进度）。 */
  readonly absorbed: boolean;
}

function dedupe(candidates: readonly Candidate[], plugins: DockPlugins): readonly Merged[] {
  const groups = new Map<string, Candidate[]>();
  const out: Merged[] = [];
  for (const candidate of candidates) {
    if (candidate.correlation === undefined) {
      out.push({ candidate, position: candidate.index, absorbed: false });
      continue;
    }
    groups.set(candidate.correlation, [...(groups.get(candidate.correlation) ?? []), candidate]);
  }
  for (const group of groups.values()) {
    const position = Math.min(...group.map((one) => one.index));
    const survivors = survivorsOf(group, plugins);
    const absorbed = survivors.length < group.length;
    for (const candidate of survivors) {
      out.push({
        candidate,
        position: survivors.length === 1 ? position : candidate.index,
        absorbed,
      });
    }
  }
  return out.sort((left, right) => left.position - right.position);
}

function progressOf(merged: readonly Merged[]): DockProgress {
  // 过渡期行只在它替下了某个通用行时计数——现状的分母本来就是工作项树，不含没有树的派出行。
  const counted = merged.filter(
    ({ candidate, absorbed }) =>
      candidate.counted !== undefined && (candidate.owner !== undefined || absorbed),
  );
  return {
    done: counted.filter(({ candidate }) => candidate.counted === 'done').length,
    total: counted.length,
  };
}

function capped(merged: readonly Merged[]): Pick<DockView, 'items' | 'overflow'> {
  const shown = new Map<string, number>();
  const overflow = new Map<string, number>();
  const items: DockItem[] = [];
  for (const { candidate } of merged) {
    if (!candidate.open) {
      continue;
    }
    const owner = candidate.owner;
    if (owner === undefined) {
      items.push(candidate.item);
      continue;
    }
    const count = shown.get(owner) ?? 0;
    if (count >= DOCK_PER_OWNER_LIMIT) {
      overflow.set(owner, (overflow.get(owner) ?? 0) + 1);
      continue;
    }
    shown.set(owner, count + 1);
    items.push(candidate.item);
  }
  return { items, overflow: [...overflow].map(([owner, count]) => ({ owner, count })) };
}

/** 面板的全部内容。**纯函数**：同一份入参永远算出同一份结果。 */
export function activeDockViewOf(
  rows: readonly GuiRow[],
  tree: readonly WorkItemView[],
  plugins: DockPlugins = NO_DOCK_PLUGINS,
): DockView {
  const candidates = [...genericCandidates(rows), ...legacyCandidates(rows, tree)].filter(
    (candidate) => candidate.owner === undefined || !plugins.disabled(candidate.owner),
  );
  const merged = dedupe(candidates, plugins);
  return { ...capped(merged), progress: progressOf(merged) };
}
