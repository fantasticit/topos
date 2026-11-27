import type { ToposHost } from './host.js';
import { watchSummonProviderDrain } from './summon-release.js';
import { wireToolGates } from './tool-gate.js';
import { recoverTaskImports } from './task-import.js';
import { readTaskTitle } from './task-title.js';
import { installUsageMetadataAccess } from './usage/query.js';
import { installUpdateReadinessAccess } from './update-preparation.js';
import { readRestartReadiness } from './restart-readiness.js';
import { startStorageService } from './storage/service.js';

export function wireHostServices(host: ToposHost): void {
  wireToolGates(host);
  installUsageMetadataAccess(host, {
    title: (workspaceId, sessionId) => readTaskTitle(host, { workspaceId, sessionId }),
  });
  installUpdateReadinessAccess(host, {
    blockers: async () => (await readRestartReadiness(host)).blockers,
  });
  startStorageService(host);
  // 召唤提供方停用时平台统一取消它名下的召唤（不靠提供方自觉）。
  watchSummonProviderDrain(host);
  void recoverTaskImports(host).catch(() => {
    process.stderr.write('任务导入恢复未完成，请在任务导入设置中重试。\n');
  });
}
