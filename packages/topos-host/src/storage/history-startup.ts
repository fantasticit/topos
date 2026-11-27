import { createLocalHistoryMaintenance, type HistoryMaintenanceReceipt } from '@topos/core/deploy';
import type { ToposHost } from '../host.js';
import { exclusivePlan, readCleanupPlan, writeCleanupPlan } from './history-plan.js';
import { scanCandidate } from './history-scan.js';
import type { CleanupPlan } from './history-types.js';
import path from 'node:path';
import { StoreError } from '@topos/core';
import { validateStorageDirectory } from './directories.js';

/** 监听开放前执行；窗口重开不会调用本入口。恢复失败必须阻止正常开写。 */
export async function runPendingStorageMaintenance(host: ToposHost): Promise<void> {
  const port = createLocalHistoryMaintenance(host.process.home);
  await port.recover();
  await exclusivePlan(host, async () => {
    const plan = await readCleanupPlan(host);
    if (!plan || !['queued', 'claimed'].includes(plan.phase)) {
      return;
    }
    if (plan.phase === 'claimed') {
      const receipt = await port.receipt(plan.id);
      applyReceipt(plan, receipt);
      plan.message = receipt
        ? '已恢复清理回执。'
        : '上次清理已中断，提交前的历史已恢复。请重新扫描后再安排。';
      plan.finishedAt = Date.now();
      await writeCleanupPlan(host, plan);
      return;
    }
    // claimed 的旧计划仅凭存储层的同 id 回执续收尾，不能重新扩大选择。
    plan.phase = 'claimed';
    await writeCleanupPlan(host, plan);
    await executePlan(host, plan);
  });
}
async function executePlan(host: ToposHost, plan: CleanupPlan): Promise<void> {
  const port = createLocalHistoryMaintenance(host.process.home);
  try {
    const selected = [];
    for (const candidate of plan.candidates) {
      const current = await scanCandidate(
        host,
        candidate.workspaceId,
        candidate.sessionId,
        plan.filters,
        Date.now(),
      ).catch(() => undefined);
      if (current?.snapshot.fingerprint === candidate.snapshot.fingerprint) {
        selected.push(candidate.snapshot);
      }
    }
    if (selected.length === 0) {
      plan.phase = 'partial';
      plan.reclaimedBytes = 0;
      plan.message = '所选历史已变化或受到保护，本次保留全部文件。';
    } else {
      const defaultBackup = path.join(
        host.process.layout.user(host.userId).dir,
        'desktop-storage',
        'backups',
      );
      if (plan.backupDirectory && plan.backupDirectory !== defaultBackup) {
        await validateStorageDirectory(host.process, plan.backupDirectory);
      }
      const receipt = await port.execute(plan.id, selected, plan.backupDirectory);
      applyReceipt(plan, receipt);
      plan.message = '已处理所选任务历史。完成后的清理无法撤销，可使用已校验的备份人工恢复。';
    }
  } catch (failure) {
    try {
      await port.recover();
      const receipt = await port.receipt(plan.id);
      applyReceipt(plan, receipt);
      plan.message = receipt
        ? '清理提交已完成，已恢复逐项回执。'
        : '清理未完成，提交前的历史已恢复。请检查备份位置和可用空间后重试。';
      if (!receipt && failure instanceof StoreError && failure.code === 'WRITE_CONFLICT') {
        plan.message = failure.message;
      }
    } catch (error) {
      plan.phase = 'recovery-required';
      plan.message =
        '历史恢复受阻，已停止存储写入。请保留数据目录和恢复材料，检查磁盘权限后重新启动后台服务。';
      // 恢复未证实时不能调用正常 DocStore 写入，更不能继续开放监听。
      throw error;
    }
  }
  plan.finishedAt = Date.now();
  await writeCleanupPlan(host, plan);
  host.emitCatalog('storage');
}
function applyReceipt(plan: CleanupPlan, receipt: HistoryMaintenanceReceipt | undefined): void {
  plan.outcomes = plan.candidates.map((candidate) => ({
    title: candidate.title,
    workspaceName: candidate.workspaceName,
    status: receipt?.items.some(
      (item) => item.directory === candidate.snapshot.directory && item.status === 'deleted',
    )
      ? 'deleted'
      : 'retained',
  }));
  plan.phase = receipt ? 'partial' : 'failed';
  if (plan.outcomes.every((item) => item.status === 'deleted')) {
    plan.phase = 'completed';
  }
  plan.reclaimedBytes = receipt?.reclaimedBytes ?? 0;
  if (receipt?.backupDirectory) {
    plan.verifiedBackupDirectory = receipt.backupDirectory;
  }
}
