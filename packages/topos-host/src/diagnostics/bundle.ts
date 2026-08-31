import type { PluginDiagnosticSessionRef } from '@topos/core';
import { doctorCheck } from '../doctor-check.js';
import { daemonHeartbeatPath, readHealth } from '../health/index.js';
import type { ToposHost } from '../host.js';
import { isDerivedSessionId } from '../session-logs.js';
import { collectSessions, indexSessions, type ExportedSession } from './sessions.js';
import { diagnosticRuntimeOf } from './plugins.js';

export const DIAGNOSTICS_BUNDLE_VERSION = 3;
export const DIAGNOSTICS_BUNDLE_KIND = 'topos.diagnostics';

export interface DiagnosticsSelection {
  readonly plugins?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly sessionIds?: readonly string[] | undefined;
}

export interface DiagnosticsBundle {
  readonly kind: string;
  readonly version: number;
  readonly exportedAt: number;
  readonly selection: {
    readonly all: boolean;
    readonly plugins: Readonly<Record<string, readonly string[]>>;
    readonly sessionIds: readonly string[];
    readonly missingResources: Readonly<Record<string, readonly string[]>>;
  };
  readonly environment: Readonly<Record<string, unknown>>;
  readonly doctor: unknown;
  readonly heartbeat: unknown;
  readonly unreadableWorkspaces: readonly string[];
  readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly sessions: readonly ExportedSession[];
}

export interface BundleTally {
  readonly bundle: DiagnosticsBundle;
  readonly resourceCount: number;
  readonly sessionCount: number;
}

async function tolerate(take: () => Promise<unknown>): Promise<unknown> {
  try {
    return await take();
  } catch (error: unknown) {
    return { note: error instanceof Error ? error.message : String(error) };
  }
}

function dedupe(
  refs: readonly PluginDiagnosticSessionRef[],
): readonly PluginDiagnosticSessionRef[] {
  const map = new Map<string, PluginDiagnosticSessionRef>();
  for (const ref of refs) {
    const old = map.get(ref.sessionId);
    if (old === undefined || ref.viaRecord === true) {
      map.set(ref.sessionId, ref);
    }
  }
  return [...map.values()];
}

/** 通用归档器只收插件资源数据与会话引用；日志字节始终由宿主读取。 */
export async function bundleOf(
  host: ToposHost,
  at: number,
  selection: DiagnosticsSelection = {},
): Promise<BundleTally> {
  const all = selection.plugins === undefined && selection.sessionIds === undefined;
  const index = await indexSessions(host);
  const disk = [...index.homeOf]
    .filter(([id]) => !isDerivedSessionId(host, id))
    .map(([sessionId, workspaceId]) => ({ sessionId, workspaceId }));
  const archive = await (
    await diagnosticRuntimeOf(host)
  ).diagnosticArchive(all ? undefined : (selection.plugins ?? {}), disk);
  const picked = all
    ? disk
    : (selection.sessionIds ?? []).map((sessionId) => ({
        sessionId,
        workspaceId: index.homeOf.get(sessionId) ?? '',
      }));
  const sessions = await collectSessions(host, dedupe([...picked, ...archive.sessionRefs]), index);
  return {
    bundle: {
      kind: DIAGNOSTICS_BUNDLE_KIND,
      version: DIAGNOSTICS_BUNDLE_VERSION,
      exportedAt: at,
      selection: {
        all,
        plugins: selection.plugins ?? {},
        sessionIds: selection.sessionIds ?? [],
        missingResources: archive.missingResources,
      },
      environment: {
        platform: process.platform,
        nodeVersion: process.version,
        hostTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        nowEpochMs: at,
        home: host.process.home,
        userId: host.userId,
        pid: host.pid,
      },
      doctor: await tolerate(() => doctorCheck(host)),
      heartbeat: await tolerate(async () =>
        readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: at }),
      ),
      unreadableWorkspaces: index.unreadableWorkspaces,
      plugins: archive.plugins,
      sessions,
    },
    resourceCount: archive.resourceCount,
    sessionCount: sessions.filter((session) => session.note === undefined).length,
  };
}
