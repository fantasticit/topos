import { type DiagnosticsPort } from '@/features/diagnostics/model/diagnostics-port.js';

import {
  readDoctorReport,
  readRunDetail,
  readSessionReplay,
  readStatsOverview,
} from '@/features/diagnostics/data/observability-commands.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';
import {
  exportDiagnostics,
  loadDiagnosticsTargets,
  revealDiagnostics,
} from '../data/diagnostics-commands.js';
import type { DiagnosticsSelectionView } from '../model/diagnostics-view.js';

export function createDiagnosticsPort(
  bridge: HostBridge | undefined,
  workspaceId: string,
): Omit<DiagnosticsPort, 'failedRuns'> | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    loadStats: () => readStatsOverview(bridge),
    checkDoctor: () => readDoctorReport(bridge),
    /*
     * **带上工作区**：`run.inspect` 得知道去哪个工作区找那条会话。宿主那边确实
     * 记着一个"当前工作区"，但靠它推断等于把顺序当成状态——用户快速切两下，
     * 这一问可能落在另一个空间上，而回来的是一句"没有这次运行"。
     */
    inspectRun: (query: { readonly sessionId: string; readonly runId: string }) =>
      readRunDetail(bridge, { ...query, workspaceId }),
    // 同一条理由：`session.replay` 也得知道去哪个工作区找那条会话。
    replaySession: (query: { readonly sessionId: string }) =>
      readSessionReplay(bridge, { ...query, workspaceId }),
    loadDiagnosticsTargets: () => loadDiagnosticsTargets(bridge),
    exportDiagnostics: (selection: DiagnosticsSelectionView) =>
      exportDiagnostics(bridge, selection),
    revealDiagnosticsExport: () => revealDiagnostics(bridge),
  };
}
