export interface SystemPageProps {
  visible: boolean;
  tab: string;
  section: string | undefined;
  navigate(pane: string, section?: string): void;
  setDirty(dirty: boolean): void;
}
export const taskKey = (task: { workspaceId: string; sessionId: string }) =>
  JSON.stringify([task.workspaceId, task.sessionId]);
export const tokenTotal = (
  tokens: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  } | null,
) =>
  tokens === null
    ? null
    : tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens;
export const formatCount = (value: number | null | undefined) =>
  value == null ? '暂无记录' : new Intl.NumberFormat('zh-CN').format(value);
export function collectionStatus(
  loading: boolean,
  error: string,
  total: number | undefined,
  count: number,
) {
  if (total === undefined && loading) {
    return 'loading' as const;
  }
  if (total === undefined && error) {
    return 'error' as const;
  }
  if (!total) {
    return 'empty' as const;
  }
  return count > 0 ? ('ready' as const) : ('no-results' as const);
}
