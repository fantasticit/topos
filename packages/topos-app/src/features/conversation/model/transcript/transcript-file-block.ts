/**
 * **文件块（U14）进转录**：命名空间帧的呈现描述里带 `files` 时，每一份落成一行文件，
 * 由所在那一轮的文件区画（`FileShelf`），不画成一张卡（硬切 C3b，design §23.15）。
 *
 * 规则只有三条，owner 一律取平台从事件类型解析出来的那一个（载荷自报的不算）：
 *
 *  1. **身份是 (owner, 文件标识)**。同一 owner 的同一标识后到者整条替换先到者，位置与
 *     归属的那一轮取首帧；不同 owner 的同一标识互不相干——插件 A 改写不了插件 B 的文件行。
 *  2. **`replaces: X`** 把同一 owner 的 X 那一行标成已取代（不再上屏），本行记下它顶替了
 *     谁（报成「修改」、给出改前改后）。X 不存在时**不改任何别的行**。
 *  3. **已被取代的不因重发而复活**：重连重放会把 X 的发布帧再送一遍，整条替换之后它
 *     仍然是旧版——判据取自「有没有同一 owner 的行声明顶替了它」，不靠行上残留的状态。
 */
import type { PresentationFile } from '../../../../shared/lib/presentation.js';
import { insertRow } from './transcript-rows.js';
import type { GuiRow } from './transcript-types.js';

/** 文件行的标识与运行无关：后一轮的取代帧要找得到前一轮那一行。 */
function fileRowId(ownerKey: string, fileId: string): string {
  return `file::${ownerKey}::${fileId}`;
}

function isOwnedFile(row: GuiRow, owner: string): boolean {
  return row.kind === 'file' && row.pluginOwner === owner;
}

function fileRowOf(
  file: PresentationFile,
  frame: { readonly seq: number; readonly owner: string; readonly ownerKey: string },
  superseded: boolean,
): GuiRow {
  return {
    id: fileRowId(frame.ownerKey, file.id),
    kind: 'file',
    seq: frame.seq,
    frozen: true,
    fileId: file.id,
    name: file.name,
    pluginOwner: frame.owner,
    ...(file.bytes === undefined ? {} : { bytes: file.bytes }),
    ...(file.locator === undefined ? {} : { locator: file.locator }),
    ...(file.replaces === undefined ? {} : { supersedes: file.replaces }),
    ...(superseded ? { status: 'superseded' } : {}),
  };
}

function upsertFile(
  rows: readonly GuiRow[],
  file: PresentationFile,
  frame: FileFrame,
): readonly GuiRow[] {
  const superseded =
    file.status === 'superseded' ||
    rows.some((row) => isOwnedFile(row, frame.owner) && row.supersedes === file.id);
  const next = fileRowOf(file, frame, superseded);
  const index = rows.findIndex((row) => row.id === next.id);
  const placed =
    index === -1
      ? insertRow(rows, next, frame.runId)
      : rows.map((row, at) =>
          at === index
            ? { ...next, ...(row.runId === undefined ? {} : { runId: row.runId }) }
            : row,
        );
  if (file.replaces === undefined) {
    return placed;
  }
  const replacedId = fileRowId(frame.ownerKey, file.replaces);
  return placed.map((row) =>
    row.id === replacedId && isOwnedFile(row, frame.owner) ? { ...row, status: 'superseded' } : row,
  );
}

export interface FileFrame {
  readonly seq: number;
  readonly runId: string | undefined;
  /** 平台解析出来的 owner 插件标识。 */
  readonly owner: string;
  /** 同一 owner 的稳定短键（行标识用它）。 */
  readonly ownerKey: string;
}

/** 把一份描述里的文件逐份落进转录。 */
export function applyFileBlock(
  rows: readonly GuiRow[],
  files: readonly PresentationFile[],
  frame: FileFrame,
): readonly GuiRow[] {
  return files.reduce((acc, file) => upsertFile(acc, file, frame), rows);
}
