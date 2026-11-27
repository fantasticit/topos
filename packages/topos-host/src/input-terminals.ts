import { listSessionEntries, openSessionLog } from '@topos/core';
import type { SessionEvent, StoredRecord } from '@topos/core';
import type {
  PlatformRunTerminal,
  PlatformTerminalPage,
  PlatformTerminalQuery,
} from '@topos/plugin-node-api';
import type { ToposHost } from './host.js';

function queryLimit(query: PlatformTerminalQuery): number {
  const limit = query.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error('终态读取数量必须在 1 到 1000 之间。');
  }
  const cursor = query.cursor;
  if (cursor === undefined) {
    return limit;
  }
  if (cursor.version !== 1 || cursor.workspaceId !== query.workspaceId) {
    throw new Error('终态游标与当前工作区不匹配，请重新读取。');
  }
  if (Object.values(cursor.positions).some((seq) => !Number.isSafeInteger(seq) || seq < 0)) {
    throw new Error('终态游标序号无效，请重新读取。');
  }
  return limit;
}

function terminalsOf(
  records: readonly StoredRecord<SessionEvent>[],
  workspaceId: string,
  sessionId: string,
): PlatformRunTerminal[] {
  let inputId: string | undefined;
  const terminals: PlatformRunTerminal[] = [];
  for (const { seq, value } of records) {
    if (value.type === 'user.message') {
      inputId = value.inputId;
    }
    if (value.type !== 'run.settled') {
      continue;
    }
    terminals.push({
      workspaceId,
      sessionId,
      seq,
      runId: value.runId,
      status: value.status,
      ...(inputId === undefined ? {} : { inputId }),
      ...(value.at === undefined ? {} : { settledAt: value.at }),
      ...(value.interruptedBy === undefined ? {} : { interruptedBy: value.interruptedBy }),
    });
  }
  return terminals;
}

/** 只读当前用户工作区的原始日志，读取失败不推进游标。 */
export async function readInputTerminals(
  host: ToposHost,
  query: PlatformTerminalQuery,
): Promise<PlatformTerminalPage> {
  const limit = queryLimit(query);
  query.signal?.throwIfAborted();
  const workspace = await host.workspaceOf(query.workspaceId);
  const entries = [...(await listSessionEntries(workspace))].sort((a, b) =>
    a.sessionId.localeCompare(b.sessionId),
  );
  const positions = Object.assign(
    Object.create(null) as Record<string, number>,
    query.cursor?.positions,
  );
  const terminals: PlatformRunTerminal[] = [];
  for (const { sessionId } of entries) {
    query.signal?.throwIfAborted();
    const records = await openSessionLog({ store: workspace.events, sessionId }).records();
    const after = positions[sessionId] ?? 0;
    const tail = records.at(-1)?.seq ?? 0;
    if (after > tail) {
      throw new Error('终态日志已缩短，请核对数据后重置游标。');
    }
    const available =
      query.from === 'latest'
        ? []
        : terminalsOf(records, query.workspaceId, sessionId).filter((one) => one.seq > after);
    const selected = available.slice(0, limit - terminals.length);
    terminals.push(...selected);
    positions[sessionId] =
      selected.length < available.length ? (selected.at(-1)?.seq ?? after) : tail;
    if (terminals.length === limit) {
      return {
        terminals,
        cursor: { version: 1, workspaceId: query.workspaceId, positions },
        hasMore: selected.length < available.length || sessionId !== entries.at(-1)?.sessionId,
      };
    }
  }
  query.signal?.throwIfAborted();
  return {
    terminals,
    cursor: { version: 1, workspaceId: query.workspaceId, positions },
    hasMore: false,
  };
}
