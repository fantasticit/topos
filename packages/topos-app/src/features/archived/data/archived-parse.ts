import type {
  ArchivedPurgeOutcome,
  ArchivedTaskPage,
  ArchivedTaskRow,
} from '@/features/archived/model/index.js';

function asRows(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function numberOr(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 把宿主那份回执收成归档页认得的形状。
 *
 * **三个可选字段一个都不补默认值**：标题、创建时刻、归档时刻各有各的"答不出"，
 * 补一个 0 或空串会让界面把"不知道"画成一个具体的答案（0 毫秒会把那条钉在 1970 年）。
 */
export function asArchivedPage(value: unknown): ArchivedTaskPage {
  const source =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const tasks = asRows(source.tasks).flatMap((row): ArchivedTaskRow[] => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as Record<string, unknown>;
    if (typeof item.sessionId !== 'string' || typeof item.workspaceId !== 'string') {
      return [];
    }
    const createdAt = numberOr(item.createdAt);
    const archivedAt = numberOr(item.archivedAt);
    return [
      {
        sessionId: item.sessionId,
        workspaceId: item.workspaceId,
        ...(typeof item.title === 'string' && item.title !== '' ? { title: item.title } : {}),
        ...(createdAt === undefined ? {} : { createdAt }),
        ...(archivedAt === undefined ? {} : { archivedAt }),
      },
    ];
  });
  const unreadable = asRows(source.unreadable).filter(
    (one): one is string => typeof one === 'string',
  );
  return { tasks, unreadable };
}

/** 清空的回执。答不上来时按"一条都没删"处理——不许把失败读成成功。 */
export function asPurgeOutcome(value: unknown): ArchivedPurgeOutcome {
  const source =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return { deleted: numberOr(source.deleted) ?? 0, failed: numberOr(source.failed) ?? 0 };
}
