import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import type { ArtifactLibrary } from '../library/library.js';
import { explainArtifact, searchAllLibraries } from './library-query.js';

/**
 * 通用文件来源（U15，design §23.19）的列举一半：把资料库行翻成平台认得的那一种条目。
 *
 * 平台只认 `{ id, name, bytes?, mediaType?, sessionId?, runId?, workspaceId?, updatedAt, removed? }`；
 * 资料库自己的类别、摘要、交付状态都不出这一层。内容已被清理的那几件照列、标 `removed`——
 * 回放与 `@` 候选今天就列着它们，检视分区才把它们滤掉。
 */
export const FILE_SOURCE_LIST_METHOD = 'library.file-list';
/** 「这份文件怎么了」：平台只认 `{ state, text, name? }` 三格。 */
export const FILE_SOURCE_EXPLAIN_METHOD = 'library.file-explain';

/** 条目上那一格类型文字；平台原样显示，不认识类别。 */
const TYPE_LABELS: Readonly<Record<string, string>> = {
  document: '文档',
  image: '图片',
  archive: '压缩包',
  data: '数据',
  code: '代码',
  report: '报告',
  other: '其他',
};

const EXPLAIN_STATES = { available: 'available', cleaned: 'removed', missing: 'missing' } as const;

export async function explainFileSource(
  library: ArtifactLibrary,
  id: string,
): Promise<{ readonly state: string; readonly text: string; readonly name?: string }> {
  const { lookup, explanation } = await explainArtifact(library, id);
  return {
    state: EXPLAIN_STATES[lookup.kind],
    text: explanation,
    ...(lookup.kind === 'missing' ? {} : { name: lookup.entry.artifact.name }),
  };
}

interface FileListParams {
  readonly sessionId?: string;
  readonly workspaceId?: string;
  readonly query?: string;
  readonly limit: number;
}

function stringParam(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

function fileListParamsOf(params: Record<string, unknown>): FileListParams {
  const limit = params.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit <= 0) {
    throw new ControlError('INVALID_PARAMS', 'limit 必须是正整数。', { rpcCode: -32602 });
  }
  const sessionId = stringParam(params, 'sessionId');
  const workspaceId = stringParam(params, 'workspaceId');
  const query = stringParam(params, 'query');
  return {
    limit,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspaceId === undefined ? {} : { workspaceId }),
    ...(query === undefined ? {} : { query }),
  };
}

export async function listFileSource(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{
  readonly items: readonly Readonly<Record<string, unknown>>[];
  readonly total: number;
}> {
  const input = fileListParamsOf(params);
  const page = await searchAllLibraries(
    context,
    input.sessionId === undefined ? undefined : { sessionId: input.sessionId },
  );
  const needle = input.query?.toLowerCase();
  const rows = page.items.filter(
    (row) =>
      (input.workspaceId === undefined || row.workspaceId === input.workspaceId) &&
      (needle === undefined || row.name.toLowerCase().includes(needle)),
  );
  const items = [...rows]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, input.limit)
    .map((row) => ({
      id: row.id,
      name: row.name,
      bytes: row.bytes,
      mediaType: row.mediaType,
      sessionId: row.sessionId,
      runId: row.runId,
      workspaceId: row.workspaceId,
      updatedAt: row.createdAt,
      ...(TYPE_LABELS[row.kind] === undefined ? {} : { typeLabel: TYPE_LABELS[row.kind] }),
      ...(row.status === 'cleaned' ? { removed: true } : {}),
    }));
  return { items, total: rows.length };
}
