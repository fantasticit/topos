import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertSafePathSegment } from '@topos/core';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import { writeFileAtomic } from '@topos/core/extension';
import {
  COPY_MARKER,
  readResourceBytes,
  resourceDigest,
  resourceFile,
  safeRelative,
} from './document-files.js';
import { copyResourceFiles } from './catalog-source.js';
import {
  assertLive,
  libraryKey,
  readRecord,
  workspaceOf,
  type LibraryAccess,
} from './library-storage.js';
import type { SkillCopyReceipt } from './library-types.js';

export interface CopyTransaction {
  readonly version: 1;
  readonly status: 'pending' | 'committed' | 'failed' | 'cancelled';
  readonly receipt: SkillCopyReceipt;
  readonly target: string;
  readonly main: string;
}

async function validateTransaction(
  access: LibraryAccess,
  raw: Record<string, unknown>,
): Promise<CopyTransaction> {
  const receipt = asRecord(raw.receipt, '副本回执');
  const scope = asRecord(receipt.scope, '安装范围');
  const name = assertSafePathSegment(requiredString(receipt, 'name'), 'skill');
  let base: string;
  if (scope.kind === 'user') {
    base = access.runtime.layout.user(access.userId).dataDir('skills');
  } else if (scope.kind === 'workspace') {
    base = path.join(
      (await workspaceOf(access, requiredString(scope, 'workspaceId'))).scope.dir,
      'skills',
    );
  } else {
    throw new ControlError('SKILL_STATE_INVALID', '副本事务的作用域无效。请恢复有效备份后重试。');
  }
  if (path.join(base, name) !== raw.target) {
    throw new ControlError(
      'SKILL_SCOPE_MISMATCH',
      '副本恢复记录不属于当前用户。请保留原文件并检查数据来源。',
    );
  }
  safeRelative(requiredString(raw, 'main'));
  return raw as unknown as CopyTransaction;
}

export async function ownedCopy(transaction: CopyTransaction): Promise<boolean> {
  try {
    const receipt = JSON.parse(
      await readFile(path.join(transaction.target, COPY_MARKER), 'utf8'),
    ) as SkillCopyReceipt;
    return (
      receipt.copyId === transaction.receipt.copyId &&
      receipt.operationId === transaction.receipt.operationId
    );
  } catch {
    return false;
  }
}

async function committedCopy(transaction: CopyTransaction): Promise<boolean> {
  if (!(await ownedCopy(transaction))) {
    return false;
  }
  await resourceFile(path.dirname(transaction.target), path.basename(transaction.target));
  const main = await readResourceBytes(transaction.target, transaction.main).catch(() => null);
  return (
    main !== null && (await resourceDigest(transaction.target)) === transaction.receipt.from.digest
  );
}

export async function recoverCopy(
  access: LibraryAccess,
  key: string,
): Promise<CopyTransaction | null> {
  const raw = await readRecord(access, key);
  if (raw === null) {
    return null;
  }
  const transaction = await validateTransaction(access, raw);
  if (!['pending', 'committed', 'failed', 'cancelled'].includes(transaction.status)) {
    throw new ControlError(
      'SKILL_STATE_INVALID',
      '副本事务记录无效。请保留原文件并恢复备份后重试。',
    );
  }
  if (transaction.status !== 'pending') {
    return transaction;
  }
  if (await committedCopy(transaction)) {
    const committed: CopyTransaction = { ...transaction, status: 'committed' };
    await access.runtime.docs.write(key, JSON.stringify(committed));
    return committed;
  }
  if (await ownedCopy(transaction)) {
    await resourceFile(path.dirname(transaction.target), path.basename(transaction.target));
    await rm(transaction.target, { recursive: true });
  }
  const failed: CopyTransaction = { ...transaction, status: 'failed' };
  await access.runtime.docs.write(key, JSON.stringify(failed));
  return failed;
}

export async function publishCopy(
  access: LibraryAccess,
  key: string,
  transaction: CopyTransaction,
  source: string,
) {
  const { target, main, receipt } = transaction;
  await access.runtime.docs.write(key, JSON.stringify(transaction));
  let owned = false;
  let published = false;
  try {
    assertLive(access);
    await mkdir(path.dirname(target), { recursive: true });
    try {
      await mkdir(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new ControlError(
          'SKILL_NAME_CONFLICT',
          '该名称已被占用，原技能未更改。请使用其他名称后重试。',
        );
      }
      throw error;
    }
    owned = true;
    await writeFile(path.join(target, COPY_MARKER), JSON.stringify(receipt), { flag: 'wx' });
    await copyResourceFiles(access, source, target, main);
    const body = await readResourceBytes(source, main);
    if (body === null) {
      throw new ControlError('SKILL_RESOURCE_LIMIT', '技能主正文过大。请减少正文后重试。');
    }
    assertLive(access);
    // 主文件最后原子发布；在此之前既有来源解析不会发现半份技能。
    await writeFileAtomic(path.join(target, main), body);
    published = true;
    await access.runtime.docs.write(key, JSON.stringify({ ...transaction, status: 'committed' }));
    return receipt;
  } catch (error) {
    if (!published) {
      if (owned) {
        await rm(target, { recursive: true, force: true });
      }
      await access.runtime.docs.write(
        key,
        JSON.stringify({
          ...transaction,
          status: access.context.signal?.aborted ? 'cancelled' : 'failed',
        }),
      );
    }
    throw error;
  }
}

export function operationKey(access: LibraryAccess, operationId: string): string {
  return libraryKey(access, `operations/${operationId}.json`);
}
