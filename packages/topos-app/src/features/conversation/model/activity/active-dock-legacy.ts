/**
 * 活动面板里**尚未迁成插件描述符**的那两类行：子代理与团队成员（转录里的 `subagent` /
 * `member` 行，配上工作项树给的状态与依赖）。
 *
 * **过渡模块，C5 / C6 删除**（硬切 C4，design §23.9）：子代理与团队迁成 owner 的键控描述符
 * （带 `activity` 与 `correlation.key`）之后，它们与工作项一样走通用投影，这份文件连同
 * `@topos/plugin-work/wire` 的过渡 import 一起删掉。在那之前，它们与通用活动行按工作项标识
 * 去重时**一律留这一行**——派给子代理 / 成员的工作项，现状本来就只留带身份的那一条。
 */
import { workItemIdOfRow } from '@/features/conversation/model/transcript/transcript-member.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { processTitle } from '@/shared/lib/agent-identity.js';
import {
  ASSIGNEE_LABELS,
  PROCESS_KIND_LABELS,
  isDoneStatus,
  processState,
} from '@/shared/lib/process-names.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

export type LegacyDockKind = 'subagent' | 'member';

/** 依赖那一格（成员 / 子代理那两档仍由界面从树上算，C6 归 owner）。 */
export interface DockDepends {
  readonly count: number;
  readonly pending: number;
  readonly waitingFor?: string | undefined;
}

export interface LegacyDockItem {
  readonly kind: LegacyDockKind;
  readonly rowId: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly status?: string | undefined;
  readonly statusLabel?: string | undefined;
  readonly assignee?: string | undefined;
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
  readonly workId?: string | undefined;
  readonly depends?: DockDepends | undefined;
}

const LEGACY_KIND_LABELS: Readonly<Record<LegacyDockKind, string>> = {
  subagent: PROCESS_KIND_LABELS['subagent'] ?? '子代理',
  member: ASSIGNEE_LABELS['topos.team.member'] ?? '团队成员',
};

/** 一条转录行说的是树上哪一项：成员行与子代理行的标识里都嵌着工作项标识。 */
export function workIdOfRow(row: GuiRow): string | undefined {
  if (row.kind === 'member') {
    return workItemIdOfRow(row.id);
  }
  if (row.kind === 'subagent') {
    return row.id.startsWith('subagent-') ? row.id.slice('subagent-'.length) : undefined;
  }
  return undefined;
}

function satisfiedOnWire(dep: WorkItemView | undefined): boolean {
  return (
    dep !== undefined &&
    (dep.status === 'done' ||
      (dep.waivers ?? []).some((waiver) => waiver.constraint === 'awaiting-dependency'))
  );
}

function dependsOf(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
): DockDepends | undefined {
  const declared = item.dependsOn ?? [];
  const ref = item.blocked?.kind === 'awaiting-dependency' ? item.blocked.ref : undefined;
  const unmet = declared.filter((id) => !satisfiedOnWire(byId.get(id)));
  const byRef = ref === undefined ? 0 : 1;
  const count = declared.length > 0 ? declared.length : byRef;
  const pending = Math.max(unmet.length, byRef);
  if (pending === 0) {
    return undefined;
  }
  const waitingId = ref ?? unmet[0];
  const title = waitingId === undefined ? undefined : byId.get(waitingId)?.title;
  return { count, pending, ...(title === undefined || title === '' ? {} : { waitingFor: title }) };
}

/** 子代理 / 成员行；已收场的不出。 */
export function legacyDockItemsOf(
  rows: readonly GuiRow[],
  tree: readonly WorkItemView[],
): readonly { readonly item: LegacyDockItem; readonly index: number; readonly done: boolean }[] {
  const byId = new Map(tree.map((one) => [one.id, one]));
  return rows.flatMap((row, index) => {
    if (row.kind !== 'subagent' && row.kind !== 'member') {
      return [];
    }
    const workId = workIdOfRow(row);
    const work = workId === undefined ? undefined : byId.get(workId);
    const status = work?.status ?? row.status;
    const assignee = work?.assignee ?? row.assignee;
    const depends = work === undefined ? undefined : dependsOf(work, byId);
    const item: LegacyDockItem = {
      kind: row.kind,
      rowId: row.id,
      title: processTitle(row),
      kindLabel: LEGACY_KIND_LABELS[row.kind],
      ...(status === undefined ? {} : { status, statusLabel: processState(status) }),
      ...(assignee === undefined ? {} : { assignee }),
      ...(row.name === undefined ? {} : { name: row.name }),
      ...(row.expert === undefined ? {} : { expert: row.expert }),
      ...(workId === undefined ? {} : { workId }),
      ...(depends === undefined ? {} : { depends }),
    };
    return [{ item, index, done: isDoneStatus(status) }];
  });
}
