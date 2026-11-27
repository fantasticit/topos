export interface IslandItem {
  workspaceId: string;
  sessionId: string;
  title?: string;
  state: string;
  statusRevision: number;
}
export interface IslandNotice<T extends IslandItem> {
  item: T;
  expiresAt?: number;
}
const active = new Set(['running', 'queued', 'needs-input']);
const keyOf = (item: IslandItem) => `${item.workspaceId}:${item.sessionId}`;

/** 首次连接只显示活动任务；只有亲眼观察到的终态跃迁才保留短时回执。 */
export function advanceIsland<T extends IslandItem>(
  before: readonly T[] | undefined,
  after: readonly T[],
  notices: readonly IslandNotice<T>[],
  now: number,
): IslandNotice<T>[] {
  const previous = new Map(before?.map((item) => [keyOf(item), item]));
  const retained = new Map(notices.map((notice) => [keyOf(notice.item), notice]));
  return after.flatMap((item): IslandNotice<T>[] => {
    if (active.has(item.state)) {
      return [{ item }];
    }
    const old = previous.get(keyOf(item));
    if (
      old !== undefined &&
      old.state !== item.state &&
      ['completed', 'stopped', 'failed'].includes(item.state)
    ) {
      return [{ item, ...(item.state === 'failed' ? {} : { expiresAt: now + 5000 }) }];
    }
    const notice = retained.get(keyOf(item));
    if (
      notice !== undefined &&
      notice.item.state === item.state &&
      (notice.expiresAt === undefined || notice.expiresAt > now)
    ) {
      return [{ ...notice, item }];
    }
    return [];
  });
}
