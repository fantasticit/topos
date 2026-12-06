/**
 * **撤销与重新应用一轮的改动**，以及给界面看的那一份。
 *
 * 两个方向是同一件事：把每个文件从「这一轮的一端」写回「另一端」。写之前先核对文件此刻
 * 还是不是这一端的样子——本轮之后又被改过的文件跳过，不拿快照盖掉别人后来的改动。
 * 中途写不进某个文件时，已经写回的那几个退回原样再报错：要么整轮换过去，要么一个都不动，
 * 用户重试时面对的还是同一个工作区。
 */
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';

import { HostError } from '../errors.js';
import { sameContent, snapshotOf, workspaceRelative } from './observed-capture.js';
import {
  readTurnChange,
  updateTurnChangeState,
  type TurnChangeFile,
  type TurnChangeRecord,
  type TurnChangeState,
} from './store.js';

export interface TurnChangeFileView {
  readonly path: string;
  readonly kind: 'modified' | 'created' | 'deleted';
  /** 文本内容；二进制或不存在时为 `null`。 */
  readonly before: string | null;
  readonly after: string | null;
  readonly textual: boolean;
  /** 本轮之后又被改过：撤销 / 重新应用时跳过。 */
  readonly skipped: boolean;
}

export interface TurnChangeView {
  readonly runId: string;
  readonly state: TurnChangeState;
  readonly complete: boolean;
  readonly concurrent: boolean;
  readonly files: readonly TurnChangeFileView[];
}

const decoder = new TextDecoder('utf-8', { fatal: true });

function bytesOf(encoded: string | null): Buffer | null {
  return encoded === null ? null : Buffer.from(encoded, 'base64');
}

function textOf(bytes: Buffer | null): string | null | undefined {
  if (bytes === null) {
    return null;
  }
  if (bytes.includes(0)) {
    return undefined;
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

function absoluteOf(root: string, relative: string): string {
  const absolute = path.resolve(root, ...relative.split('/'));
  if (workspaceRelative(root, absolute) === undefined) {
    throw new HostError('TURN_CHANGES_INVALID', '本轮改动记录无法读取。');
  }
  return absolute;
}

/** 这一轮此刻停在哪一端：已应用即改后，已撤销即改前。 */
function currentEnd(file: TurnChangeFile, state: TurnChangeState): Buffer | null {
  return bytesOf(state === 'applied' ? file.after : file.before);
}

async function driftedOf(root: string, file: TurnChangeFile, state: TurnChangeState) {
  const current = await snapshotOf(absoluteOf(root, file.path));
  return current === 'too-large' || !sameContent(current, currentEnd(file, state));
}

function kindOf(file: TurnChangeFile): TurnChangeFileView['kind'] {
  if (file.before === null) {
    return 'created';
  }
  return file.after === null ? 'deleted' : 'modified';
}

async function viewOf(root: string, record: TurnChangeRecord): Promise<TurnChangeView> {
  const files: TurnChangeFileView[] = [];
  for (const file of record.files) {
    const before = textOf(bytesOf(file.before));
    const after = textOf(bytesOf(file.after));
    const textual = before !== undefined && after !== undefined;
    files.push({
      path: file.path,
      kind: kindOf(file),
      before: textual ? before : null,
      after: textual ? after : null,
      textual,
      skipped: await driftedOf(root, file, record.state),
    });
  }
  return {
    runId: record.runId,
    state: record.state,
    complete: record.complete,
    concurrent: record.concurrent,
    files,
  };
}

async function requireRecord(
  workspace: WorkspaceContext,
  sessionId: string,
  runId: string,
): Promise<TurnChangeRecord> {
  const record = await readTurnChange(workspace, sessionId, runId);
  if (record === undefined) {
    throw new HostError('TURN_CHANGES_NOT_FOUND', '本轮改动无法完整记录，撤销不可用。');
  }
  return record;
}

export async function readTurnChangeView(
  workspace: WorkspaceContext,
  sessionId: string,
  runId: string,
): Promise<TurnChangeView> {
  return viewOf(workspace.scope.root, await requireRecord(workspace, sessionId, runId));
}

async function put(absolute: string, content: Buffer | null): Promise<void> {
  if (content === null) {
    await unlink(absolute).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    });
    return;
  }
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
}

/** 写失败的那一份：界面据 `details.path` 说出是哪个文件（T050）。 */
function writeFailed(relative: string): HostError {
  return new HostError('TURN_CHANGES_WRITE_FAILED', `撤销未完成：${relative} 无法写入`, {
    details: { path: relative },
  });
}

async function moveTo(
  root: string,
  record: TurnChangeRecord,
  target: TurnChangeState,
): Promise<void> {
  const done: { absolute: string; back: Buffer | null }[] = [];
  for (const file of record.files) {
    if (await driftedOf(root, file, record.state)) {
      continue;
    }
    const absolute = absoluteOf(root, file.path);
    try {
      await put(absolute, bytesOf(target === 'reverted' ? file.before : file.after));
      done.push({ absolute, back: currentEnd(file, record.state) });
    } catch {
      for (const one of done.reverse()) {
        await put(one.absolute, one.back).catch(() => undefined);
      }
      throw writeFailed(file.path);
    }
  }
}

/** 撤销（`reverted`）或重新应用（`applied`）一轮。已在目标那一端即原样返回。 */
export async function moveTurnChange(
  workspace: WorkspaceContext,
  sessionId: string,
  runId: string,
  target: TurnChangeState,
): Promise<TurnChangeView> {
  const record = await requireRecord(workspace, sessionId, runId);
  if (!record.complete || record.concurrent) {
    throw new HostError('TURN_CHANGES_UNAVAILABLE', '本轮改动无法完整记录，撤销不可用。');
  }
  if (record.state === target) {
    return viewOf(workspace.scope.root, record);
  }
  await moveTo(workspace.scope.root, record, target);
  const next = await updateTurnChangeState(workspace, sessionId, record, target);
  return viewOf(workspace.scope.root, next);
}
