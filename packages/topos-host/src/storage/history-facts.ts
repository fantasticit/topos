import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDerivedSessionId } from '@topos/core/protocol';
import type { ToposHost } from '../host.js';
import { isHolderAlive, readLock } from '../session-lock.js';
import { retainedByProvider } from './providers.js';
import { protectionSnapshot } from './protection.js';
import { persistentPresentation } from '../persistent-sessions.js';
import { withPluginSessionPresentation } from '../plugin-session-presentation.js';

/** 直接只读解析字节，不触发 EventStore 的尾部修复或序号恢复。 */
export async function historyFacts(home: string, directory: string, names: readonly string[]) {
  let seq = 0;
  let lastActivity = 0;
  let title: string | undefined;
  let running = false;
  let extended = false;
  const approvals = new Set<string>();
  for (const name of names.filter((n) => /^events-\d{5,}\.jsonl$/.test(n)).sort()) {
    const raw = await readFile(path.join(home, directory, name), 'utf8');
    if (!raw.endsWith('\n')) {
      throw new Error('历史文件未完整写入');
    }
    for (const line of raw
      .replace(/^\uFEFF/, '')
      .split('\n')
      .filter(Boolean)) {
      const record = JSON.parse(line) as { seq: number; value: Record<string, unknown> };
      if (record.seq !== ++seq || !record.value || typeof record.value.type !== 'string') {
        throw new Error('历史序号或内容无效');
      }
      const event = record.value;
      if (typeof event.at === 'number' && Number.isFinite(event.at)) {
        lastActivity = Math.max(lastActivity, event.at);
      }
      if (event.type === 'user.message' && typeof event.text === 'string' && title === undefined) {
        title = event.text.slice(0, 200);
      }
      if (event.type === 'run.model') {
        running = true;
      }
      if (event.type === 'run.settled') {
        running = false;
      }
      foldApproval(approvals, event);
      // 扩展事件的保留语义由 owner 证明；缺少证明时保留。
      if (event.type === 'extension') {
        extended = true;
      }
    }
  }
  if (seq === 0 || lastActivity === 0) {
    throw new Error('历史缺少活动时间');
  }
  return {
    lastActivity,
    title: title ?? '未命名任务',
    unresolved: running || approvals.size > 0 || extended,
  };
}

function foldApproval(approvals: Set<string>, event: Record<string, unknown>): void {
  if (typeof event.approvalId !== 'string') {
    return;
  }
  if (event.type === 'approval.requested') {
    approvals.add(event.approvalId);
  }
  if (event.type === 'approval.resolved') {
    approvals.delete(event.approvalId);
  }
}

export async function liveProtection(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<boolean> {
  const protection = await protectionSnapshot(host);
  if (
    !protection.complete ||
    protection.refs.some((ref) => ref.workspaceId === workspaceId && ref.sessionId === sessionId)
  ) {
    return true;
  }
  if (
    isDerivedSessionId(sessionId) ||
    host.hasViewer(sessionId) ||
    host.requests.list(sessionId).length > 0 ||
    host.sessions.hasBacklog(sessionId)
  ) {
    return true;
  }
  const session = host.sessions.get(sessionId);
  if (session && !['idle', 'error'].includes(session.phase)) {
    return true;
  }
  const presented = await withPluginSessionPresentation(host, {
    sessionId,
    workspaceId,
    phase: 'idle',
  });
  if (presented.presentation?.pinned || persistentPresentation(presented.presentation)) {
    return true;
  }
  const lock = await readLock(host.process.docs, sessionId);
  if (lock && lock.holder !== host.lifecycleId && isHolderAlive(lock.pid)) {
    return true;
  }
  return retainedByProvider(host, workspaceId, sessionId);
}

export function allowedHistoryFile(name: string): boolean {
  return (
    /^events-\d{5,}\.jsonl$/.test(name) ||
    name === 'spans.jsonl' ||
    name === 'archived' ||
    name === 'task-metadata.json' ||
    /^spill\/[^/]+\.txt$/.test(name)
  );
}
