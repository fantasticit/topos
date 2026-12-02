import { lstat, rename, rm } from 'node:fs/promises';
import type { DocStore } from '@topos/core';
import {
  recoverPluginMutations,
  type PluginInstallationMaintenance,
} from './plugin-mutation-recovery.js';
import { pluginPackageDigest } from './package-digest.js';
import {
  ensureInstallationRoot,
  installationPaths,
  PluginInstallationError,
  readInstallationRecords,
  syncPluginDirectory,
  writeInstallationRecord,
  type PluginInstallationRecord,
} from './plugin-install-store.js';

export async function installationTargetExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

/** 调用方必须持安装租约，且在任何本地发现和导入之前调用。 */
export async function recoverPluginInstallations(
  root: string,
  docs: DocStore,
  maintenance?: PluginInstallationMaintenance,
): Promise<void> {
  await ensureInstallationRoot(root);
  await recoverPluginMutations(root, docs, maintenance);
  const records = await readInstallationRecords(docs);
  for (const record of records) {
    await recoverRecord(root, docs, record);
  }
}

async function recoverRecord(
  root: string,
  docs: DocStore,
  record: PluginInstallationRecord,
): Promise<void> {
  const paths = installationPaths(root, record);
  if (record.action !== undefined && ['queued', 'prepared'].includes(record.phase)) {
    if (record.phase === 'prepared') {
      throw new PluginInstallationError('PLUGIN_INSTALL_RECOVERY_REQUIRED');
    }
    return;
  }
  if (record.phase === 'recovery-required') {
    throw new PluginInstallationError('PLUGIN_INSTALL_RECOVERY_REQUIRED');
  }
  if (record.phase === 'committed') {
    if (
      !(await installationTargetExists(paths.target)) ||
      (await pluginPackageDigest(paths.target)) !== record.digest
    ) {
      throw new PluginInstallationError('PLUGIN_INSTALL_COMMITTED_CONTENT_CHANGED');
    }
    return;
  }
  if (record.phase === 'prepared' && (await installationTargetExists(paths.target))) {
    if ((await pluginPackageDigest(paths.target)) !== record.digest) {
      await writeInstallationRecord(docs, { ...record, phase: 'recovery-required' });
      throw new PluginInstallationError('PLUGIN_INSTALL_RECOVERY_REQUIRED');
    }
    await rename(paths.target, paths.quarantine);
    await syncPluginDirectory(root);
  }
  if (
    record.phase === 'prepared' ||
    record.phase === 'inspecting' ||
    record.phase === 'preview-ready'
  ) {
    await rm(paths.staging, { recursive: true, force: true });
    await writeInstallationRecord(docs, { ...record, phase: 'rolled-back' });
  }
}
