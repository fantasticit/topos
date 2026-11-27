import { HostError } from '../errors.js';
import { listAllSessions } from '../session-logs.js';
import { streamIdForSession, type SessionEvent } from '@topos/core';
import type { SessionRecords } from '@topos/core/observability';
import type { ToposHost } from '../host.js';

export interface DiagnosticSelection {
  readonly includeRecentErrors: boolean;
  readonly contributionKeys: readonly string[];
  readonly run?: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly runId: string;
  };
}
export function diagnosticSelectionOf(raw: Record<string, unknown>): DiagnosticSelection {
  const keys = raw.contributionKeys;
  if (
    Object.keys(raw).some(
      (key) => !['includeRecentErrors', 'contributionKeys', 'run'].includes(key),
    ) ||
    typeof raw.includeRecentErrors !== 'boolean' ||
    !Array.isArray(keys) ||
    keys.length > 100 ||
    keys.some((key) => typeof key !== 'string' || key.length > 256)
  ) {
    throw new HostError('INVALID_PARAMS', '诊断范围无效。请重新选择需要收集的内容。');
  }
  let run: DiagnosticSelection['run'];
  if (raw.run !== undefined) {
    const ref = raw.run as Record<string, unknown> | null;
    if (
      typeof ref !== 'object' ||
      ref === null ||
      Object.keys(ref).length !== 3 ||
      ['workspaceId', 'sessionId', 'runId'].some(
        (key) => typeof ref[key] !== 'string' || ref[key] === '',
      )
    ) {
      throw new HostError('INVALID_PARAMS', '诊断任务范围无效。请从任务列表重新选择。');
    }
    run = {
      workspaceId: ref.workspaceId as string,
      sessionId: ref.sessionId as string,
      runId: ref.runId as string,
    };
  }
  return {
    includeRecentErrors: raw.includeRecentErrors,
    contributionKeys: [...new Set(keys as string[])],
    ...(run === undefined ? {} : { run }),
  };
}

export async function diagnosticRunRecords(
  host: ToposHost,
  run: NonNullable<DiagnosticSelection['run']>,
  signal?: AbortSignal,
) {
  const groups = await listAllSessions(host);
  if (
    !groups.some(
      (group) => group.workspaceId === run.workspaceId && group.sessionIds.includes(run.sessionId),
    )
  ) {
    throw new HostError('DIAGNOSTIC_SCOPE_REJECTED', '诊断任务已不可访问。请重新选择任务后重试。');
  }
  const workspace = await host.workspaceOf(run.workspaceId);
  if (workspace.events.readBounded === undefined) {
    throw new HostError(
      'DIAGNOSTIC_READ_UNAVAILABLE',
      '当前存储不支持有界诊断读取。请缩小诊断范围后重试。',
    );
  }
  const selected: { seq: number; value: SessionEvent }[] = [];
  for await (const record of workspace.events.readBounded(streamIdForSession(run.sessionId), {
    maxBytes: 8 * 1024 * 1024,
    ...(signal === undefined ? {} : { signal }),
  })) {
    const value = record.value;
    if (
      typeof value === 'object' &&
      value !== null &&
      'runId' in value &&
      value.runId === run.runId
    ) {
      selected.push({ seq: record.seq, value: value as SessionEvent });
    }
  }
  if (selected.length === 0) {
    throw new HostError('DIAGNOSTIC_SCOPE_REJECTED', '所选运行已不可访问。请重新选择运行后重试。');
  }
  return selected as SessionRecords;
}
