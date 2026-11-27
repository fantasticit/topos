import { createHash } from 'node:crypto';
import path from 'node:path';
import { assertSafePathSegment, userDataDocKey, type ProcessContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

export interface LibraryAccess {
  readonly context: PluginControlContext;
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly root: string;
}
export function libraryAccess(context: PluginControlContext): LibraryAccess {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError(
      'SKILL_SCOPE_UNAVAILABLE',
      '当前用户的数据访问不可用。请重新打开应用后重试。',
    );
  }
  const userId = assertSafePathSegment(context.userId, 'user');
  context.userScope?.assertActive();
  return {
    context,
    runtime: context.runtime,
    userId,
    root: context.runtime.layout.user(userId).dataDir('skill-catalog'),
  };
}
export function hashOf(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
export function libraryKey(access: LibraryAccess, relative: string): string {
  return userDataDocKey(access.userId, 'skill-catalog', relative);
}
export function readerKey(access: LibraryAccess, identity: unknown): string {
  return userDataDocKey(access.userId, 'skills', `reader/${hashOf(JSON.stringify(identity))}.json`);
}
export function assertLive(access: LibraryAccess): void {
  access.context.userScope?.assertActive();
  access.context.signal?.throwIfAborted();
}
export async function readRecord(
  access: LibraryAccess,
  key: string,
): Promise<Record<string, unknown> | null> {
  const raw = await access.runtime.docs.read(key);
  if (raw === null) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      (value as Record<string, unknown>).version === 1
    ) {
      return value as Record<string, unknown>;
    }
  } catch {
    /* 损坏文档不能作为空状态覆盖。 */
  }
  throw new ControlError(
    'SKILL_STATE_INVALID',
    '技能数据无法读取或版本不受支持。请保留原文件并恢复有效备份后重试。',
  );
}
export async function exclusive<T>(
  access: LibraryAccess,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  assertLive(access);
  const runExclusive = access.runtime.docs.runExclusive;
  if (runExclusive === undefined) {
    throw new ControlError(
      'SKILL_LOCK_UNAVAILABLE',
      '当前存储不支持安全的并发修改。请更换支持文件锁的本机存储后重试。',
    );
  }
  return runExclusive(key, async () => {
    assertLive(access);
    return task();
  });
}
export async function workspaceOf(access: LibraryAccess, id: string) {
  const workspace = await access.context.workspace?.contextOf?.(
    assertSafePathSegment(id, 'workspace'),
  );
  if (workspace === undefined) {
    throw new ControlError(
      'SKILL_WORKSPACE_UNAVAILABLE',
      '工作区暂时不可用。请选择已有工作区后重试。',
    );
  }
  if (workspace.userId !== access.userId || workspace.scope.workspaceId !== id) {
    throw new ControlError(
      'SKILL_SCOPE_MISMATCH',
      '所选技能不属于当前用户或工作区。请刷新目录后重新选择。',
    );
  }
  return workspace;
}
export function snapshotRoot(access: LibraryAccess, digest: string): string {
  if (!/^[a-f0-9]{64}$/u.test(digest)) {
    throw new ControlError('SKILL_RESOURCE_MISSING', '技能修订不存在。请重新打开来源后重试。');
  }
  return path.join(access.root, 'snapshots', digest);
}
