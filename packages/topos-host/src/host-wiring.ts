import { startAuxiliaryService } from './auxiliary/service.js';
import type { PluginBackgroundServices } from './plugin-background-services.js';
import { nativeLifecycleOf } from './native/lifecycle.js';
import type { ToposHost } from './host.js';
import { watchSummonProviderDrain } from './summon-release.js';
import { wireToolGates } from './tool-gate.js';
import { recoverTaskImports } from './task-import.js';
import { readTaskTitle } from './task-title.js';
import { installUsageMetadataAccess } from './usage/query.js';
import { installUpdateReadinessAccess } from './update-preparation.js';
import { readRestartReadiness } from './restart-readiness.js';
import { startStorageService } from './storage/service.js';

const startupTasks = new WeakMap<ToposHost, readonly Promise<unknown>[]>();

export function hostStartupTasks(host: ToposHost): readonly Promise<unknown>[] {
  return startupTasks.get(host) ?? [];
}

export function wireHostServices(host: ToposHost, background: PluginBackgroundServices): void {
  nativeLifecycleOf(host, {
    coverage: 'background',
    read: () => background.readLifecycle(),
    prepare: () => background.prepareLifecycle(),
  });
  const auditCleanup = host.security.audit.cleanupExpired();
  // 提前处理拒绝；关闭流程仍等待并报告原始失败。
  void auditCleanup.catch(() => undefined);
  wireToolGates(host);
  installUsageMetadataAccess(host, {
    title: (workspaceId, sessionId) => readTaskTitle(host, { workspaceId, sessionId }),
  });
  installUpdateReadinessAccess(host, {
    blockers: async () => (await readRestartReadiness(host)).blockers,
  });
  startStorageService(host);
  startAuxiliaryService(host);
  // 召唤提供方停用时平台统一取消它名下的召唤（不靠提供方自觉）。
  watchSummonProviderDrain(host);
  const importRecovery = recoverTaskImports(host).then(
    () => undefined,
    () => {
      process.stderr.write('任务导入恢复未完成，请在任务导入设置中重试。\n');
    },
  );
  startupTasks.set(host, [auditCleanup, importRecovery]);
}
