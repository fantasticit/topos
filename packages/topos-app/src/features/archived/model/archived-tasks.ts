import type { ArchivedTaskRow } from '@/features/archived/model/archived-types.js';
import { mentionPlainText } from '@/shared/lib/mention.js';

/** 标识只露前八位：一整条 uuid 占满整行，而它对用户不表达任何东西。 */
const ID_HEAD = 8;

/**
 * 这一行上写什么。
 *
 * 没有标题的会话（一句话都没说过）不摆裸 uuid，也不编一个标题出来——摆一个
 * "未命名任务 · 8f3c1a2e" 至少让用户分得清两条无标题的记录不是同一条。
 */
export function archivedTitleOf(row: ArchivedTaskRow): { text: string; untitled: boolean } {
  const title = row.title?.trim() ?? '';
  if (title !== '') {
    return { text: title, untitled: false };
  }
  return { text: `未命名任务 · ${row.sessionId.slice(0, ID_HEAD)}`, untitled: true };
}

/**
 * 搜索。**没有标题的那些按标识匹配**：只匹配标题的话，它们在搜索框里永远搜不到，
 * 而归档页恰恰是用来找那些说不出名字的旧记录的。
 *
 * **匹配的是屏幕上那句话，不是事件里那一串。** 标题里的引用存的是
 * `@agent{claude|Claude Code}`，拿原文去匹配的结果是「Claude Code」一条都搜不到，
 * 而能搜到的是没有人会去打的 `@agent{claude`。`mentionPlainText` 与这一行的渲染
 * （`MentionText`）读的是同一份解析，两边不会漂移。
 */
export function matchArchived(row: ArchivedTaskRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return true;
  }
  const title = mentionPlainText(row.title ?? '').toLowerCase();
  return title.includes(needle) || row.sessionId.toLowerCase().includes(needle);
}

export interface ArchivedGroup {
  readonly workspaceId: string;
  readonly rows: readonly ArchivedTaskRow[];
}

/**
 * 按工作区收成几组，**组的先后按第一次出现的顺序**。
 *
 * 不另排一次：上游已经按归档时刻倒序排好，按工作区名重排会让"最近归档的那一组"
 * 跑到列表中间，而用户来这一页找的正是刚收起来的那条。
 */
export function groupArchivedByWorkspace(
  rows: readonly ArchivedTaskRow[],
): readonly ArchivedGroup[] {
  const order: string[] = [];
  const byWorkspace = new Map<string, ArchivedTaskRow[]>();
  for (const row of rows) {
    const bucket = byWorkspace.get(row.workspaceId);
    if (bucket === undefined) {
      order.push(row.workspaceId);
      byWorkspace.set(row.workspaceId, [row]);
      continue;
    }
    bucket.push(row);
  }
  return order.map((workspaceId) => ({ workspaceId, rows: byWorkspace.get(workspaceId) ?? [] }));
}
