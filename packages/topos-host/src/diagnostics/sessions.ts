import type { ChildSessionLog } from '@topos/core/observability';

import type { ToposHost } from '../host.js';
import {
  childLogsOf,
  listAllSessionEntries,
  readSessionLog,
  isDerivedSessionId,
} from '../session-logs.js';

export interface SessionRef {
  readonly sessionId: string;

  readonly workspaceId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;

  readonly viaRunRecord?: boolean;
}

export interface ExportedSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;

  readonly records: readonly unknown[];

  readonly children: readonly ChildSessionLog[];

  readonly note?: string;
}

export interface SessionIndex {
  readonly homeOf: ReadonlyMap<string, string>;
  readonly derivedIds: ReadonlySet<string>;
  readonly siblingsOf: ReadonlyMap<string, readonly string[]>;

  readonly unreadableWorkspaces: readonly string[];
}

export async function indexSessions(host: ToposHost): Promise<SessionIndex> {
  const homeOf = new Map<string, string>();
  const siblingsOf = new Map<string, readonly string[]>();
  const unreadableWorkspaces: string[] = [];
  for (const group of await listAllSessionEntries(host)) {
    if (group.unreadable) {
      unreadableWorkspaces.push(group.workspaceId);
      continue;
    }
    const ids = group.entries.map((entry) => entry.sessionId);
    siblingsOf.set(group.workspaceId, ids);
    for (const sessionId of ids) {
      homeOf.set(sessionId, group.workspaceId);
    }
  }
  return {
    homeOf,
    siblingsOf,
    unreadableWorkspaces,
    derivedIds: new Set([...homeOf.keys()].filter(isDerivedSessionId)),
  };
}

function noteOf(error: unknown): string {
  return `这条对话的日志未能读取：${error instanceof Error ? error.message : String(error)}`;
}

function missingNote(ref: SessionRef, unreadableCount: number): string {
  const head = `盘上找不到对话「${ref.sessionId}」的日志`;
  const body =
    ref.viaRunRecord === true
      ? `${head}：这次触发留下了运行记录，却没有留下对话内容。`
      : `${head}。它可能已被删除。`;

  return unreadableCount === 0 || ref.workspaceId !== ''
    ? body
    : `${body}（本次有 ${String(unreadableCount)} 个工作区未能打开，它也可能在其中之一。）`;
}

function unreachableNote(ref: SessionRef): string {
  return (
    `对话「${ref.sessionId}」所在的工作区「${ref.workspaceId}」这一趟打不开，` +
    '因此没有取到它的日志。这不等于它不存在——那份日志可能仍在盘上。'
  );
}

export async function collectSessions(
  host: ToposHost,
  refs: readonly SessionRef[],
  index: SessionIndex,
): Promise<readonly ExportedSession[]> {
  const unreachable = new Set(index.unreadableWorkspaces);
  const out: ExportedSession[] = [];
  for (const ref of refs) {
    const head = {
      sessionId: ref.sessionId,
      workspaceId: ref.workspaceId,
      ...(ref.metadata === undefined ? {} : { metadata: ref.metadata }),
    };
    const home = index.homeOf.get(ref.sessionId);
    if (home === undefined) {
      const note = unreachable.has(ref.workspaceId)
        ? unreachableNote(ref)
        : missingNote(ref, unreachable.size);
      out.push({ ...head, records: [], children: [], note });
      continue;
    }
    const candidates = index.siblingsOf.get(home) ?? [];
    try {
      out.push({
        ...head,
        // **以盘上那份为准**：`ref.workspaceId` 可能来自一份任务定义的快照，
        // 而任务被改到别的工作区之后，那一位说的是"它现在该在哪跑"，不是"它当时跑在哪"。
        workspaceId: home,
        records: await readSessionLog(host, home, ref.sessionId),
        children: await childLogsOf(host, home, ref.sessionId, candidates),
      });
    } catch (error: unknown) {
      out.push({ ...head, records: [], children: [], note: noteOf(error) });
    }
  }
  return out;
}
