import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertSafePathSegment } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { copyResourceFiles } from './catalog-source.js';
import { COPY_MARKER, readResourceBytes, resourceDigest } from './document-files.js';
import {
  assertLive,
  exclusive,
  libraryKey,
  snapshotRoot,
  workspaceOf,
  type LibraryAccess,
} from './library-storage.js';
import { readHubPreview } from './hub-preview.js';
import { assertProposalDirectory } from './proposal-transaction.js';
import type { HubSkill, HubSource } from './hub-types.js';
import type { PublishedSkillRef } from './library-types.js';

export interface HubInstallReceipt {
  readonly schemaVersion: 1;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly name: string;
  readonly displayName: string;
  readonly slug: string;
  readonly owner?: string;
  readonly version: string;
  readonly digest: string;
  readonly from: PublishedSkillRef;
  readonly operationId: string;
  readonly installedAt: string;
  readonly source: HubSource;
}
export async function hubInstallRoot(access: LibraryAccess, params: Record<string, unknown>) {
  if (params.scope === 'workspace') {
    return path.join(
      (await workspaceOf(access, requiredString(params, 'workspaceId'))).scope.dir,
      'skills',
    );
  }
  if (params.scope !== 'user') {
    throw new ControlError('INVALID_PARAMS', '请选择当前用户或工作区安装范围。');
  }
  return access.runtime.layout.user(access.userId).dataDir('skills');
}
const exists = async (file: string) =>
  await stat(file).then(
    () => true,
    () => false,
  );
/** 可恢复的同盘交换：旧副本先移入事务备份，成功发布后才清除备份。 */
export async function recoverHubTransactions(root: string) {
  await assertProposalDirectory(root);
  const entries = await readdir(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  });
  for (const name of entries.filter((one) => one.startsWith('.hub-transaction-'))) {
    const area = path.join(root, name);
    await assertProposalDirectory(area);
    let journal: { name: string; operationId: string };
    try {
      journal = JSON.parse(await readFile(path.join(area, 'transaction.json'), 'utf8'));
    } catch {
      continue;
    }
    const target = path.join(root, assertSafePathSegment(journal.name, 'skill'));
    await assertProposalDirectory(target);
    const backup = path.join(area, 'old');
    if (await exists(target)) {
      const installed = await readHubReceipt(target);
      if (installed?.operationId !== journal.operationId && (await exists(backup))) {
        throw new ControlError(
          'HUB_RECOVERY_CONFLICT',
          '技能安装恢复时发现另一份副本，备份已保留。请备份本机技能后重新打开应用。',
        );
      }
    } else if (await exists(backup)) {
      await rename(backup, target);
    }
    await rm(area, { recursive: true, force: true });
  }
}
async function readHubReceipt(root: string): Promise<HubInstallReceipt | null> {
  try {
    const bytes = await readResourceBytes(root, COPY_MARKER, 64 * 1024);
    const raw = JSON.parse(bytes?.toString('utf8') ?? 'null') as HubInstallReceipt | null;
    return raw?.schemaVersion === 1 &&
      typeof raw.sourceId === 'string' &&
      typeof raw.slug === 'string' &&
      typeof raw.digest === 'string'
      ? raw
      : null;
  } catch {
    return null;
  }
}
export async function listHubInstalled(access: LibraryAccess, params: Record<string, unknown>) {
  const root = await hubInstallRoot(access, params);
  return exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    await recoverHubTransactions(root);
    const entries = await readdir(root, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return [];
        }
        throw error;
      },
    );
    const items: HubInstallReceipt[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }
      const receipt = await readHubReceipt(path.join(root, entry.name));
      if (receipt !== null && receipt.name === entry.name) {
        items.push(receipt);
      }
    }
    return { items };
  });
}
function sameSkill(receipt: HubInstallReceipt | null, sourceId: string, item: HubSkill) {
  return (
    receipt?.sourceId === sourceId && receipt.slug === item.slug && receipt.owner === item.owner
  );
}
export async function installHubSkill(access: LibraryAccess, params: Record<string, unknown>) {
  const preview = await readHubPreview(access, requiredString(params, 'previewId'));
  const root = await hubInstallRoot(access, params);
  const name = assertSafePathSegment(
    typeof params.name === 'string' ? params.name : preview.catalog.name,
    'skill',
  );
  const target = path.join(root, name);
  return exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    await recoverHubTransactions(root);
    await assertProposalDirectory(target);
    const existing = await readHubReceipt(target);
    if (await exists(target)) {
      if (params.update !== true || !sameSkill(existing, preview.source.id, preview.item)) {
        throw new ControlError(
          'SKILL_NAME_CONFLICT',
          '已存在同名技能，原文件未更改。请更换安装名称或明确选择更新。',
        );
      }
      if ((await resourceDigest(target)) !== existing!.digest) {
        throw new ControlError(
          'HUB_LOCAL_CHANGED',
          '本地技能已修改，无法自动覆盖。请先备份或另存副本，再卸载旧版后安装。',
        );
      }
    } else if (params.update === true) {
      throw new ControlError('HUB_NOT_INSTALLED', '待更新的本地技能不存在。请刷新后重新安装。');
    }
    const snapshot = snapshotRoot(access, preview.catalog.resource.digest);
    if ((await resourceDigest(snapshot)) !== preview.catalog.resource.digest) {
      throw new ControlError('HUB_PREVIEW_CHANGED', '预览内容校验失败。请重新阅读并安装。');
    }
    const receipt: HubInstallReceipt = {
      schemaVersion: 1,
      sourceId: preview.source.id,
      sourceName: preview.source.name,
      source: { ...preview.source, hasToken: false },
      name,
      displayName: preview.item.name,
      slug: preview.item.slug,
      ...(preview.item.owner ? { owner: preview.item.owner } : {}),
      version: preview.item.version!,
      digest: preview.catalog.resource.digest,
      from: preview.catalog.resource,
      operationId: randomUUID(),
      installedAt: new Date().toISOString(),
    };
    await mkdir(root, { recursive: true });
    const area = await mkdtemp(path.join(root, '.hub-transaction-'));
    const stage = path.join(area, 'new');
    await mkdir(stage);
    let published = false;
    try {
      await copyResourceFiles(access, snapshot, stage);
      await writeFile(path.join(stage, COPY_MARKER), JSON.stringify(receipt), { flag: 'wx' });
      await writeFile(
        path.join(area, 'transaction.json'),
        JSON.stringify({ name, operationId: receipt.operationId }),
        { flag: 'wx' },
      );
      assertLive(access);
      if (await exists(target)) {
        if ((await resourceDigest(target)) !== existing!.digest) {
          throw new ControlError(
            'HUB_LOCAL_CHANGED',
            '本地技能在安装期间发生变化。请重新检查后重试。',
          );
        }
        await rename(target, path.join(area, 'old'));
      }
      try {
        assertLive(access);
        await rename(stage, target);
        published = true;
      } catch (error) {
        if (await exists(path.join(area, 'old'))) {
          await rename(path.join(area, 'old'), target);
        }
        throw error;
      }
      return receipt;
    } finally {
      if (published || !(await exists(path.join(area, 'old')))) {
        await rm(area, { recursive: true, force: true });
      }
    }
  });
}
export async function uninstallHubSkill(access: LibraryAccess, params: Record<string, unknown>) {
  const root = await hubInstallRoot(access, params);
  const name = assertSafePathSegment(requiredString(params, 'name'), 'skill');
  return exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    await recoverHubTransactions(root);
    const target = path.join(root, name);
    await assertProposalDirectory(target);
    if ((await readHubReceipt(target)) === null) {
      throw new ControlError(
        'HUB_NOT_INSTALLED',
        '该技能不是来自公开来源的安装副本。请刷新后重新选择。',
      );
    }
    assertLive(access);
    await rm(target, { recursive: true });
    return { removed: true };
  });
}
