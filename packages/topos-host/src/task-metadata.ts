import path from 'node:path';
import { listSessionEntries, type WorkspaceContext } from '@topos/core';
import { isDerivedSessionId } from '@topos/core/protocol';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';

export interface TaskMetadata {
  readonly schemaVersion: 1;
  readonly title: string;
  readonly revision: number;
  readonly updatedAt: number;
}
export interface TaskRef {
  readonly workspaceId: string;
  readonly sessionId: string;
}
export function taskMetadataKey(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(
    workspace.process.layout.session(workspace.userId, workspace.workspaceId, sessionId).dir,
    'task-metadata.json',
  );
}
export function validateTaskTitle(value: string): string {
  const title = value.trim();
  if (
    title === '' ||
    [...title].length > 200 ||
    [...title].some((char) => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127)
  ) {
    throw new HostError('INVALID_TITLE', '任务名称无效。请填写不超过200个字符的单行名称。');
  }
  return title;
}
export async function readTaskMetadata(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<TaskMetadata | undefined> {
  const raw = await workspace.process.docs.read(taskMetadataKey(workspace, sessionId));
  if (raw === null) {
    return undefined;
  }
  let doc: TaskMetadata;
  try {
    doc = JSON.parse(raw) as TaskMetadata;
  } catch {
    throw new HostError(
      'INVALID_TASK_METADATA',
      '任务名称记录无法读取。请保留原数据并重新打开任务。',
    );
  }
  if (
    doc === null ||
    typeof doc !== 'object' ||
    doc.schemaVersion !== 1 ||
    !Number.isSafeInteger(doc.revision) ||
    doc.revision < 1 ||
    !Number.isFinite(doc.updatedAt) ||
    typeof doc.title !== 'string'
  ) {
    throw new HostError(
      'INVALID_TASK_METADATA',
      '任务名称记录无法读取。请保留原数据并重新打开任务。',
    );
  }
  validateTaskTitle(doc.title);
  return doc;
}
/** 先检查清单，避免把拼错的目标当成新工作区创建。 */
export async function requireTaskWorkspace(host: ToposHost, ref: TaskRef) {
  const paths = host.process.layout.workspace(host.userId, ref.workspaceId);
  host.process.layout.session(host.userId, ref.workspaceId, ref.sessionId);
  if (!(await host.process.docs.exists(paths.manifest)) || isDerivedSessionId(ref.sessionId)) {
    throw new HostError('TASK_NOT_FOUND', '任务不存在或当前不可编辑。请刷新任务列表后重试。');
  }
  const workspace = await host.workspaceOf(ref.workspaceId);
  const live = host.sessions.get(ref.sessionId);
  const exists =
    live?.workspaceId === ref.workspaceId ||
    (await listSessionEntries(workspace)).some((item) => item.sessionId === ref.sessionId);
  if (!exists) {
    throw new HostError('TASK_NOT_FOUND', '任务不存在。请刷新任务列表后重试。');
  }
  return workspace;
}
export async function renameTask(
  host: ToposHost,
  ref: TaskRef,
  value: string,
  expectedRevision: number,
): Promise<TaskMetadata> {
  const title = validateTaskTitle(value);
  const workspace = await requireTaskWorkspace(host, ref);
  const key = taskMetadataKey(workspace, ref.sessionId);
  const docs = workspace.process.docs;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new HostError('INVALID_REVISION', '任务版本无效。请重新打开重命名窗口。');
  }
  if (docs.runExclusive === undefined) {
    throw new HostError(
      'RENAME_UNAVAILABLE',
      '当前存储不支持安全修改任务名称。请使用本机存储后重试。',
    );
  }
  const result = await docs.runExclusive(key, async () => {
    const current = await readTaskMetadata(workspace, ref.sessionId);
    if ((current?.revision ?? 0) !== expectedRevision) {
      throw new HostError('TITLE_CONFLICT', '任务名称已被修改。请核对最新名称后重试。');
    }
    if (current?.title === title) {
      return current;
    }
    const doc: TaskMetadata = {
      schemaVersion: 1,
      title,
      revision: expectedRevision + 1,
      updatedAt: Date.now(),
    };
    await docs.write(key, JSON.stringify(doc));
    return doc;
  });
  host.emitCatalog('sessions');
  return result;
}
