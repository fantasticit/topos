import type { PluginDiagnosticTarget } from '@topos/core';
import type { ToposHost } from '../host.js';
import { firstUserTextOf, isDerivedSessionId, listAllSessionEntries } from '../session-logs.js';
import { diagnosticRuntimeOf } from './plugins.js';

export interface DiagnosticsSessionTarget {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly createdAt?: number;
  readonly title?: string;
}

export interface DiagnosticsTargets {
  readonly resources: readonly PluginDiagnosticTarget[];
  readonly sessions: readonly DiagnosticsSessionTarget[];
  readonly unreadableWorkspaces: readonly string[];
}

function byRecency(left: DiagnosticsSessionTarget, right: DiagnosticsSessionTarget): number {
  if (left.createdAt === right.createdAt) {
    return left.sessionId.localeCompare(right.sessionId);
  }
  if (left.createdAt === undefined) {
    return 1;
  }
  if (right.createdAt === undefined) {
    return -1;
  }
  return right.createdAt - left.createdAt;
}

/** 宿主只列会话；领域资源与关联关系由各插件贡献，不读完整日志。 */
export async function collectDiagnosticsTargets(host: ToposHost): Promise<DiagnosticsTargets> {
  const sessions: DiagnosticsSessionTarget[] = [];
  const unreadableWorkspaces: string[] = [];
  for (const group of await listAllSessionEntries(host)) {
    if (group.unreadable) {
      unreadableWorkspaces.push(group.workspaceId);
      continue;
    }
    for (const entry of group.entries) {
      if (isDerivedSessionId(host, entry.sessionId)) {
        continue;
      }
      const title = await firstUserTextOf(host, group.workspaceId, entry.sessionId);
      sessions.push({
        sessionId: entry.sessionId,
        workspaceId: group.workspaceId,
        ...(entry.createdAt === undefined ? {} : { createdAt: entry.createdAt }),
        ...(title === undefined ? {} : { title }),
      });
    }
  }
  const refs = sessions.map(({ sessionId, workspaceId }) => ({ sessionId, workspaceId }));
  const resources = await (await diagnosticRuntimeOf(host)).diagnosticTargets(refs);
  return { resources, sessions: sessions.sort(byRecency), unreadableWorkspaces };
}
