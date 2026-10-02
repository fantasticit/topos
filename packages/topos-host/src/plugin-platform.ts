import { indexSessions, collectSessions } from './diagnostics/sessions.js';
import { listAllSessionEntries, firstUserTextOf, isDerivedSessionId } from './session-logs.js';
import { doctorCheck } from './doctor-check.js';
import { readHealth, daemonHeartbeatPath } from './health/index.js';
import { deleteWorkspaceFile, renameWorkspaceFile } from './file-mutations.js';
import { readDisabledCapabilities } from './capability-state.js';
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
    isCapabilityEnabled: async (id: string) =>
      !(await readDisabledCapabilities(host.process.docs)).has(id),
    selectSummon: (workspace: string, session: string, summon: SummonRef) =>
      selectSessionSummon(host, workspace, session, summon),
  };
}
