import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { isSafePathSegment, type WorkspaceContext } from '@topos/core';
import { writeFileAtomic } from '@topos/core/extension';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import type { DefinitionReferences, DefinitionSkillReference } from '../definition-reference.js';

const queues = new Map<string, Promise<unknown>>();

export function referenceFile(workspace: WorkspaceContext, id: string): string {
  if (!isSafePathSegment(id)) {
    throw new ControlError('INVALID_PARAMS', '定义标识无效，请重新选择。');
  }
  return path.join(workspace.scope.paths.dataDir('teams'), 'definition-references', `${id}.json`);
}

/** 所有定义修改共用同一把锁；无跨进程原语时仅保证进程内串行。 */
export function mutateDefinition<T>(
  workspace: WorkspaceContext,
  id: string,
  change: () => Promise<T>,
): Promise<T> {
  const file = referenceFile(workspace, id);
  const exclusive = () => workspace.process.docs.runExclusive?.(file, change) ?? change();
  const next = (queues.get(file) ?? Promise.resolve()).then(exclusive);
  queues.set(file, next);
  void next
    .finally(() => {
      if (queues.get(file) === next) {
        queues.delete(file);
      }
    })
    .catch(() => undefined);
  return next;
}

function snapshotOf(value: unknown, digest: string) {
  const snapshot = value === undefined ? undefined : asRecord(value, '引用快照');
  if (
    snapshot !== undefined &&
    (snapshot.digest !== digest ||
      typeof snapshot.body !== 'string' ||
      Buffer.byteLength(snapshot.body) > 1_048_576)
  ) {
    throw new ControlError('INVALID_PARAMS', '引用快照无效或超过读取上限，请重新添加来源。');
  }
  return snapshot === undefined ? undefined : { digest, body: snapshot.body as string };
}

function providerOf(raw: Record<string, unknown>, callerId?: string): string {
  const providerId = requiredString(raw, 'providerId');
  if (callerId !== undefined && callerId !== providerId) {
    throw new ControlError(
      'REFERENCE_SOURCE_MISMATCH',
      '引用来源与当前调用方不一致，请重新选择来源。',
    );
  }
  return providerId;
}

export function parseReference(
  value: unknown,
  workspaceId: string,
  callerId?: string,
): DefinitionSkillReference {
  const raw = asRecord(value, '引用来源');
  const providerId = providerOf(raw, callerId);
  const sourceId = requiredString(raw, 'sourceId');
  const digest = requiredString(raw, 'digest');
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    throw new ControlError('INVALID_PARAMS', '引用来源或内容摘要无效，请重新选择来源。');
  }
  const published = raw.kind === 'skill' && raw.version === 1;
  const scope = published ? 'user' : raw.scope;
  if (scope !== 'user' && scope !== 'workspace') {
    throw new ControlError('INVALID_PARAMS', '引用作用域无效。');
  }
  if (scope === 'workspace' && raw.sourceWorkspaceId !== workspaceId) {
    throw new ControlError('REFERENCE_SCOPE_MISMATCH', '引用不属于当前工作区，请重新选择。');
  }
  const version = (published ? raw.declaredVersion : raw.version) ?? null;
  if (version !== null && (typeof version !== 'string' || version.trim() === '')) {
    throw new ControlError('INVALID_PARAMS', '来源版本无效，请重新读取来源。');
  }
  const entryId = raw.entryId === undefined ? undefined : requiredString(raw, 'entryId');
  const sourceWorkspaceId = scope === 'workspace' ? workspaceId : undefined;
  const referenceId = createHash('sha256')
    .update(JSON.stringify([providerId, sourceId, entryId, scope, sourceWorkspaceId]))
    .digest('hex');
  const snapshot = snapshotOf(raw.snapshot, digest);
  return {
    ...(snapshot === undefined ? {} : { snapshot: { digest, body: snapshot.body as string } }),
    referenceId,
    providerId,
    sourceId,
    digest,
    version,
    scope,
    displayName: requiredString(raw, 'displayName'),
    addedAt: Date.now(),
    ...(entryId === undefined ? {} : { entryId }),
    ...(sourceWorkspaceId === undefined ? {} : { sourceWorkspaceId }),
  };
}

export async function readDefinitionReferences(
  workspace: WorkspaceContext,
  id: string,
): Promise<DefinitionReferences> {
  const file = referenceFile(workspace, id);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, definitionId: id, revision: 0, references: [] };
    }
    throw error;
  }
  const raw = asRecord(JSON.parse(text), '定义引用');
  if (raw.version !== 1 || raw.definitionId !== id || !Number.isSafeInteger(raw.revision)) {
    throw new Error('定义引用记录无法读取，请核对本地数据后重试。');
  }
  if ((raw.revision as number) < 0 || !Array.isArray(raw.references)) {
    throw new Error('定义引用记录格式无效。');
  }
  const references = raw.references.map((item: unknown) => {
    const normalized = parseReference(item, workspace.workspaceId);
    const stored = asRecord(item, '引用');
    if (stored.referenceId !== normalized.referenceId || typeof stored.addedAt !== 'number') {
      throw new Error('引用记录身份无效。');
    }
    return { ...normalized, addedAt: stored.addedAt };
  });
  return { version: 1, definitionId: id, revision: raw.revision as number, references };
}

export async function writeDefinitionReferences(
  workspace: WorkspaceContext,
  document: DefinitionReferences,
): Promise<void> {
  await writeFileAtomic(
    referenceFile(workspace, document.definitionId),
    `${JSON.stringify(document, null, 2)}\n`,
  );
}
export async function clearDefinitionReferences(
  workspace: WorkspaceContext,
  id: string,
): Promise<void> {
  await rm(referenceFile(workspace, id), { force: true });
}
