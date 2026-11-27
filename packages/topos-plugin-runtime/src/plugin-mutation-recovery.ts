import { rename, rm } from 'node:fs/promises';
import type { DocStore } from '@topos/core';
import { pluginPackageDigest } from './package-digest.js';
import { installationTargetExists } from './plugin-install-recovery.js';
import {
  installationPaths,
  PluginInstallationError,
  readInstallationRecords,
  syncPluginDirectory,
  writeInstallationRecord,
  type PluginInstallationRecord,
} from './plugin-install-store.js';
export type PluginInstallationMaintenance = (commit: () => Promise<void>) => Promise<void>;
async function expectDigest(target: string, expected: string | undefined) {
  if (
    !(await installationTargetExists(target)) ||
    (await pluginPackageDigest(target)) !== expected
  ) {
    throw new PluginInstallationError('PLUGIN_INSTALL_RECOVERY_REQUIRED');
  }
}
async function previousOf(docs: DocStore, record: PluginInstallationRecord) {
  const previous = (await readInstallationRecords(docs)).find(
    (item) => item.operationId === record.previousOperationId,
  );
  if (
    !previous ||
    previous.ownerUserId !== record.ownerUserId ||
    previous.pluginId !== record.pluginId ||
    previous.digest !== record.previousDigest
  ) {
    throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_INVALID');
  }
  return previous;
}
async function rollback(root: string, docs: DocStore, record: PluginInstallationRecord) {
  const paths = installationPaths(root, record);
  const previous = await previousOf(docs, record);
  if (await installationTargetExists(paths.quarantine)) {
    await expectDigest(paths.quarantine, record.previousDigest);
    if (await installationTargetExists(paths.target)) {
      await expectDigest(paths.target, record.digest);
      await rename(paths.target, paths.staging);
    }
    await rename(paths.quarantine, paths.target);
  } else {
    await expectDigest(paths.target, record.previousDigest);
  }
  await rm(paths.staging, { recursive: true, force: true });
  await syncPluginDirectory(root);
  await writeInstallationRecord(docs, { ...previous, phase: 'committed' });
  await writeInstallationRecord(docs, { ...record, phase: 'rolled-back' });
}
async function apply(root: string, docs: DocStore, record: PluginInstallationRecord) {
  const paths = installationPaths(root, record);
  const previous = await previousOf(docs, record);
  await expectDigest(paths.target, record.previousDigest);
  if (record.action === 'upgrade') {
    await expectDigest(paths.staging, record.digest);
  }
  const prepared = { ...record, phase: 'prepared' as const };
  await writeInstallationRecord(docs, prepared);
  await rename(paths.target, paths.quarantine);
  if (record.action === 'upgrade') {
    await rename(paths.staging, paths.target);
  }
  await syncPluginDirectory(root);
  await writeInstallationRecord(docs, { ...previous, phase: 'superseded' });
  await writeInstallationRecord(docs, {
    ...record,
    phase: record.action === 'uninstall' ? 'removed' : 'committed',
    installedAt: Date.now(),
  });
  await rm(paths.staging, { recursive: true, force: true });
}
/** 必须由组合根持跨进程维护租约，且位于任何插件发现之前。缺端口时持久队列保持等待。 */
export async function recoverPluginMutations(
  root: string,
  docs: DocStore,
  maintenance?: PluginInstallationMaintenance,
) {
  const pending = (await readInstallationRecords(docs)).filter(
    (record) => record.action !== undefined && ['queued', 'prepared'].includes(record.phase),
  );
  if (!pending.length) {
    return;
  }
  if (maintenance === undefined) {
    return;
  }
  await maintenance(async () => {
    for (const record of pending) {
      try {
        if (record.phase === 'prepared') {
          await rollback(root, docs, record);
        } else {
          await apply(root, docs, record);
        }
      } catch (error) {
        const latest = (await readInstallationRecords(docs)).find(
          (item) => item.operationId === record.operationId,
        );
        if (latest && ['committed', 'removed'].includes(latest.phase)) {
          continue;
        }
        if (latest?.phase === 'prepared') {
          try {
            await rollback(root, docs, latest);
          } catch {
            await writeInstallationRecord(docs, { ...latest, phase: 'recovery-required' });
          }
        } else {
          await writeInstallationRecord(docs, { ...record, phase: 'rejected' });
        }
        throw error;
      }
    }
  });
}
