/**
 * 通用文件来源条目（U15）的用例夹具：owner 是 `file-frames.ts` 那个合成插件。
 *
 * 旧用例按资料库行的形状写数据（`createdAt` / `status`）；`asFileEntries` 把那种形状翻成
 * 条目，用例只改喂法、不改断言。
 */
import type { FileEntry } from '@/features/file-sources/index.js';

import { FILE_OWNER } from './file-frames.js';

interface RowLike {
  readonly id: string;
  readonly name: string;
  readonly bytes?: number;
  readonly createdAt?: number;
  readonly mediaType?: string;
  readonly sessionId?: string;
  readonly runId?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly status?: string;
  readonly kind?: string;
}

const TYPE_LABELS: Readonly<Record<string, string>> = {
  document: '文档',
  image: '图片',
  archive: '压缩包',
  data: '数据',
  code: '代码',
  report: '报告',
  other: '其他',
};

export function asFileEntry(row: RowLike, owner: string = FILE_OWNER): FileEntry {
  const typeLabel = row.kind === undefined ? undefined : TYPE_LABELS[row.kind];
  return {
    owner,
    source: 'files',
    id: row.id,
    name: row.name,
    updatedAt: row.createdAt ?? 0,
    ...(row.bytes === undefined ? {} : { bytes: row.bytes }),
    ...(row.mediaType === undefined ? {} : { mediaType: row.mediaType }),
    ...(row.sessionId === undefined ? {} : { sessionId: row.sessionId }),
    ...(row.runId === undefined ? {} : { runId: row.runId }),
    ...(row.workspaceId === undefined ? {} : { workspaceId: row.workspaceId }),
    ...(typeLabel === undefined ? {} : { typeLabel }),
    ...(row.status === 'cleaned' ? { removed: true } : {}),
  };
}

export function asFileEntries(rows: readonly RowLike[], owner?: string): FileEntry[] {
  return rows.map((row) => asFileEntry(row, owner));
}
