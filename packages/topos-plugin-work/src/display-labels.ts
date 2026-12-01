/**
 * 工作项给人看的那几张词表：状态、执行者、受阻原因（硬切 C4）。
 *
 * 它们此前住在平台的 `@topos/ui`（`process-names.ts` 的 `ASSIGNEE_LABELS` / `BLOCKED_LABELS`）
 * 与 App 的任务清单卡里——平台替工作项说话。现在由 owner 写进描述符（条目的 `mark` /
 * `state` / `tags`，活动的 `kindLabel` / `status` / `detail`），平台只按闭集画图形。
 *
 * **措辞逐字沿用现状**（`control/rules/user-facing-copy.md` 的术语表）：迁移是换说话的人，不是换说法。
 */
import type { DisplayMark } from '@topos/core/extension';

import type { WorkItemView, WorkViewStatus } from './wire/view.js';

/** 工作项状态 → 闭集标记 + 状态字。取消与中断不是完成，落「已停止」那一档（design §23.9 07d）。 */
export const STATUS_DISPLAY: Readonly<
  Record<WorkViewStatus, { readonly mark: DisplayMark; readonly label: string }>
> = {
  pending: { mark: 'pending', label: '待办' },
  in_progress: { mark: 'running', label: '运行中' },
  blocked: { mark: 'blocked', label: '受阻' },
  done: { mark: 'done', label: '已完成' },
  failed: { mark: 'failed', label: '失败' },
  cancelled: { mark: 'stopped', label: '已取消' },
};

/** 「谁在干」那枚标签：措辞与色调。`self` 不标。认不出的派发键原样透传、落中性档。 */
const ASSIGNEES: Readonly<Record<string, { readonly label: string; readonly tone: string }>> = {
  job: { label: '后台作业', tone: 'teal' },
  'topos.external-agent': { label: 'Agent 运行时', tone: 'slate' },
  'topos.subagent': { label: '子代理', tone: 'violet' },
  'topos.team.member': { label: '团队成员', tone: 'cyan' },
  user: { label: '待处理', tone: 'amber' },
};

/**
 * 执行者提供了展示身份（`performer.label`，由执行者从自己的不可变快照填写）就显示它，色调仍随派发键；
 * 没有时（旧项、不提供身份的执行者）维持派发键那一档。
 */
export function assigneeTagOf(
  item: Pick<WorkItemView, 'assignee' | 'performer'>,
): { readonly label: string; readonly tone: string } | undefined {
  const { assignee } = item;
  if (assignee === 'self') {
    return undefined;
  }
  const base = Object.hasOwn(ASSIGNEES, assignee)
    ? ASSIGNEES[assignee]
    : { label: assignee, tone: 'slate' };
  const label = item.performer?.label;
  return label === undefined || label === '' || base === undefined
    ? base
    : { label, tone: base.tone };
}

/** 受阻卡在什么上。认不出那一档说「等待中」，不把不透明分类摆给用户。 */
const BLOCKED: Readonly<Record<string, string>> = {
  'awaiting-user': '待回复',
  'awaiting-approval': '等待审批',
  'awaiting-dependency': '等待依赖',
  'awaiting-quota': '等待资源配额',
};

export function blockedReasonOf(kind: string): string {
  return Object.hasOwn(BLOCKED, kind) ? (BLOCKED[kind] ?? '等待中') : '等待中';
}

/**
 * 引用文法（`@kind{id|label}`）的纯文本形态。**只用于只吃字符串的那几格**（标签、说明行）：
 * 那里画不出芯片，把内部文法原样摆出去，读屏软件会一个字符一个字符念出来。与界面
 * `mentionPlainText` 逐字同一套规则；标题那一格由平台按引用文法画成芯片，不经过这里。
 */
const MENTION_TOKEN = /@([a-z][a-z0-9-]*)\{([^}]*)\}/g;
const LABELLED_KINDS: ReadonlySet<string> = new Set(['file', 'agent', 'expert']);

export function plainMention(text: string): string {
  return text.replace(MENTION_TOKEN, (token, kind: string, body: string) => {
    if (body === '') {
      return token;
    }
    if (!LABELLED_KINDS.has(kind)) {
      return `@${body}`;
    }
    const bar = body.indexOf('|');
    const id = bar === -1 ? body : body.slice(0, bar);
    return id === '' ? token : `@${bar === -1 ? body : body.slice(bar + 1)}`;
  });
}
