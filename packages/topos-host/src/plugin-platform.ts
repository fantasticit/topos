import { indexSessions, collectSessions } from './diagnostics/sessions.js';
import { listAllSessionEntries, firstUserTextOf, isDerivedSessionId } from './session-logs.js';
import { doctorCheck } from './doctor-check.js';
import { readHealth, daemonHeartbeatPath } from './health/index.js';
import { deleteWorkspaceFile, renameWorkspaceFile } from './file-mutations.js';
import { pluginEnablementOf } from './enabled-plugin-set.js';
import type { ToposHost } from './host.js';
import type { SummonRef } from '@topos/core/protocol';
import { applySummon } from './summon.js';
export async function selectSessionSummon(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  summon: SummonRef,
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await applySummon(host, workspace, sessionId, summon);
}
export function createPluginPlatform(host: ToposHost) {
  return {
    diagnostics: {
      indexSessions: () => indexSessions(host),
      collectSessions: (
        refs: Parameters<typeof collectSessions>[1],
        index: Parameters<typeof collectSessions>[2],
      ) => collectSessions(host, refs, index),
      listEntries: async () =>
        (await listAllSessionEntries(host)).map((group) => ({
          ...group,
          entries: group.entries.map((entry) => ({
            ...entry,
            derived: isDerivedSessionId(entry.sessionId),
          })),
        })),
      firstText: (workspace: string, session: string) => firstUserTextOf(host, workspace, session),
      doctor: () => doctorCheck(host),
      heartbeat: async (at: number) =>
        readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: at }),
    },
    deleteWorkspaceFile,
    renameWorkspaceFile,
    /*
     * 与运行装配同一个判据（含环境变量锁定与依赖级联）；不归开关管理的键没有任何一处关得掉它。
     */
    isCapabilityEnabled: async (key: string) =>
      (await pluginEnablementOf(host)).states.find((state) => state.key === key)?.enabled ?? true,
    selectSummon: (workspace: string, session: string, summon: SummonRef) =>
      selectSessionSummon(host, workspace, session, summon),
  };
}
