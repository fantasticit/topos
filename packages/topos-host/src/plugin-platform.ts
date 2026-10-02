import { indexSessions, collectSessions } from './diagnostics/sessions.js';
import { listAllSessionEntries, firstUserTextOf, isDerivedSessionId } from './session-logs.js';
import { doctorCheck } from './doctor-check.js';
import { readHealth, daemonHeartbeatPath } from './health/index.js';
import { deleteWorkspaceFile, renameWorkspaceFile } from './file-mutations.js';
import { readDisabledCapabilities } from './capability-state.js';
import { connectorManagerFor } from './connectors/wiring.js';
import type { ToposHost } from './host.js';
import type { SummonRef } from '@topos/core/protocol';
import { applySummon } from './summon.js';
import { readSessionLog } from './session-logs.js';
import { projectInputOutcome } from '@topos/plugin-node-api';
import { BRAND_NAME } from './brand.js';
export async function selectSessionSummon(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  summon: SummonRef,
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await applySummon(host, workspace, sessionId, summon);
}
export async function sessionInputOutcome(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  inputId: string,
) {
  const records = await readSessionLog(host, workspaceId, sessionId);
  return projectInputOutcome(
    records.map((one) => one.value),
    inputId,
    { failureText: `任务未完成，请在${BRAND_NAME}中查看运行记录。` },
  );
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
    inputOutcome: (workspace: string, session: string, input: string) =>
      sessionInputOutcome(host, workspace, session, input),
    notifications: () => connectorManagerFor(host),
  };
}
