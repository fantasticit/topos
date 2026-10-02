import type { PluginDiagnosticsAccess } from '@topos/plugin-node-api';
import type { ChildSessionLog } from '@topos/core/observability';
import type { AutomationOwner } from '../host-context.js';
export interface SessionRef {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly viaRunRecord?: boolean;
}
export interface ExportedSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly automationTaskId?: string;
  readonly records: readonly unknown[];
  readonly children: readonly ChildSessionLog[];
  readonly note?: string;
}
export type SessionIndex = Awaited<ReturnType<PluginDiagnosticsAccess['indexSessions']>>;
export interface DiagnosticsContext extends AutomationOwner {
  readonly pid: number;
  readonly diagnostics: PluginDiagnosticsAccess;
}
