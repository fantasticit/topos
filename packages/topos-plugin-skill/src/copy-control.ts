import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { assertSafePathSegment } from '@topos/core';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import { publishedResource, pinSnapshot } from './catalog-source.js';
import {
  operationKey,
  publishCopy,
  recoverCopy,
  type CopyTransaction,
} from './copy-transaction.js';
import { importPreview } from './import-preview.js';
import {
  exclusive,
  libraryKey,
  snapshotRoot,
  workspaceOf,
  type LibraryAccess,
} from './library-storage.js';
import type { SkillInstallScope } from './library-types.js';
import { resourceRef } from './resource-ref.js';
import { findSkillFile, SKILL_FILE_NAME, USER_SKILLS_DIRNAME } from './source.js';

function scopeOf(value: unknown): SkillInstallScope {
  const row = asRecord(value, '安装范围');
  if (row.kind === 'user') {
    return { kind: 'user' };
  }
  if (row.kind !== 'workspace') {
    throw new ControlError('INVALID_PARAMS', '安装范围无效。请选择当前用户或工作区。');
  }
  return {
    kind: 'workspace',
    workspaceId: assertSafePathSegment(requiredString(row, 'workspaceId'), 'workspace'),
  };
}

export async function createCopy(access: LibraryAccess, params: Record<string, unknown>) {
  const operationId = assertSafePathSegment(requiredString(params, 'operationId'), 'operation');
  const scope = scopeOf(params.scope);
  const root =
    scope.kind === 'user'
      ? access.runtime.layout.user(access.userId).dataDir(USER_SKILLS_DIRNAME)
      : path.join((await workspaceOf(access, scope.workspaceId)).scope.dir, USER_SKILLS_DIRNAME);
  const name = assertSafePathSegment(requiredString(params, 'name'), 'skill');
  const displayName = requiredString(params, 'displayName');
  const resource = resourceRef(params.resource);
  return exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    const key = operationKey(access, operationId);
    const previous = await recoverCopy(access, key);
    if (previous !== null) {
      if (
        previous.receipt.name !== name ||
        previous.receipt.displayName !== displayName ||
        JSON.stringify(previous.receipt.from) !== JSON.stringify(resource) ||
        JSON.stringify(previous.receipt.scope) !== JSON.stringify(scope)
      ) {
        throw new ControlError(
          'SKILL_OPERATION_CONFLICT',
          '该操作标识已用于另一副本。请刷新后重新确认。',
        );
      }
      if (previous.status === 'committed') {
        return previous.receipt;
      }
      throw new ControlError(
        'SKILL_OPERATION_FINISHED',
        '上次副本操作已结束且未提交。请使用新的操作重试。',
      );
    }
    if (resource.kind !== 'catalog') {
      throw new ControlError('INVALID_PARAMS', '请选择公开或导入预览中的技能来源。');
    }
    if (params.previewId !== undefined) {
      const preview = await importPreview(access, requiredString(params, 'previewId'));
      if (
        !preview.entries.some(
          (entry) => JSON.stringify(entry.item.resource) === JSON.stringify(resource),
        )
      ) {
        throw new ControlError('SKILL_PREVIEW_CHANGED', '所选技能不属于该预览。请重新预览后重试。');
      }
    }
    const source = await publishedResource(access, resource);
    await pinSnapshot(access, source.item, source.root);
    const snapshot = snapshotRoot(access, resource.digest);
    const main = path.basename((await findSkillFile(snapshot, SKILL_FILE_NAME)) as string);
    const transaction: CopyTransaction = {
      version: 1,
      status: 'pending',
      main,
      target: path.join(root, name),
      receipt: {
        version: 1,
        copyId: randomUUID(),
        name,
        displayName,
        scope,
        from: resource,
        ...(source.item.version === undefined ? {} : { declaredVersion: source.item.version }),
        installedAt: new Date().toISOString(),
        operationId,
        resource: {
          kind: 'local',
          origin: scope.kind,
          name,
          ...(scope.kind === 'workspace' ? { workspaceId: scope.workspaceId } : {}),
        },
      },
    };
    return publishCopy(access, key, transaction, snapshot);
  });
}

export async function copyStatus(access: LibraryAccess, params: Record<string, unknown>) {
  const id = assertSafePathSegment(requiredString(params, 'operationId'), 'operation');
  return exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    const result = await recoverCopy(access, operationKey(access, id));
    return result === null
      ? { status: 'missing' }
      : { status: result.status, receipt: result.receipt };
  });
}

/** 只恢复当前选定范围的事务；不要求用户级目录具备其他工作区的访问能力。 */
export async function listCopyStatuses(access: LibraryAccess, params: Record<string, unknown>) {
  return exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    const keys = await access.runtime.docs.list(libraryKey(access, 'operations'));
    const operations = [];
    for (const key of keys) {
      const raw = await access.runtime.docs.read(key);
      if (raw === null) {
        continue;
      }
      const record = JSON.parse(raw) as CopyTransaction;
      const scope = record.receipt?.scope;
      const selected =
        params.scope === 'workspace'
          ? scope?.kind === 'workspace' && scope.workspaceId === params.workspaceId
          : scope?.kind === 'user';
      if (!selected) {
        continue;
      }
      const result = await recoverCopy(access, key);
      if (result !== null) {
        operations.push({ status: result.status, receipt: result.receipt });
      }
    }
    return { operations };
  });
}
