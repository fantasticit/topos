/**
 * **本轮改动的落盘**：每条会话一份索引、每一轮一份记录，都在会话目录下。
 *
 * 索引只放摘要（界面列卡片用），改前改后的内容放在各轮自己的记录里，按需才读。
 * 只保留最近 {@link KEEP_TURNS} 轮：新的一轮挤掉最旧的那一轮时，连同它的记录一起删掉——
 * 快照是撤销的原料，不是第二份历史。
 */
import path from 'node:path';
import type { WorkspaceContext } from '@topos/core';

/** 每条会话保留多少轮的改前快照。 */
export const KEEP_TURNS = 20;

/** 一个文件在这一轮里的改前、改后。`null` 即那一刻文件不存在（新建 / 删除）。 */
export interface TurnChangeFile {
  /** 工作区相对路径，`/` 分隔。 */
  readonly path: string;
  /** base64。 */
  readonly before: string | null;
  readonly after: string | null;
}

export type TurnChangeState = 'applied' | 'reverted';

export interface TurnChangeSummary {
  readonly runId: string;
  readonly at: number;
  readonly fileCount: number;
  /** 改前内容是否完整留下；不完整即不可撤销。 */
  readonly complete: boolean;
  /** 这一轮进行时同一工作区还有别的任务在改文件。 */
  readonly concurrent: boolean;
  readonly state: TurnChangeState;
}

export interface TurnChangeRecord extends TurnChangeSummary {
  readonly files: readonly TurnChangeFile[];
}

interface IndexDoc {
  readonly schemaVersion: 1;
  readonly turns: readonly TurnChangeSummary[];
}

const SAFE_RUN_ID = /^[\w-]{1,128}$/u;

function sessionDirOf(workspace: WorkspaceContext, sessionId: string): string {
  return workspace.process.layout.session(workspace.userId, workspace.workspaceId, sessionId).dir;
}

function indexKey(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(sessionDirOf(workspace, sessionId), 'turn-changes.json');
}

function recordKey(workspace: WorkspaceContext, sessionId: string, runId: string): string {
  if (!SAFE_RUN_ID.test(runId)) {
    throw new Error(`轮次标识不合法：${runId}`);
  }
  return path.join(sessionDirOf(workspace, sessionId), 'turn-changes', `${runId}.json`);
}

function summaryOf(record: TurnChangeRecord): TurnChangeSummary {
  return {
    runId: record.runId,
    at: record.at,
    fileCount: record.fileCount,
    complete: record.complete,
    concurrent: record.concurrent,
    state: record.state,
  };
}

/** 读不出来（缺失、损坏、旧格式）一律按没有：快照是附属数据，坏了不该挡住打开会话。 */
export async function listTurnChanges(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<readonly TurnChangeSummary[]> {
  const raw = await workspace.process.docs.read(indexKey(workspace, sessionId));
  if (raw === null) {
    return [];
  }
  try {
    const doc = JSON.parse(raw) as IndexDoc;
    return doc.schemaVersion === 1 && Array.isArray(doc.turns) ? doc.turns : [];
  } catch {
    return [];
  }
}

export async function readTurnChange(
  workspace: WorkspaceContext,
  sessionId: string,
  runId: string,
): Promise<TurnChangeRecord | undefined> {
  const raw = await workspace.process.docs.read(recordKey(workspace, sessionId, runId));
  if (raw === null) {
    return undefined;
  }
  try {
    const record = JSON.parse(raw) as TurnChangeRecord;
    return record.runId === runId && Array.isArray(record.files) ? record : undefined;
  } catch {
    return undefined;
  }
}

async function writeIndex(
  workspace: WorkspaceContext,
  sessionId: string,
  turns: readonly TurnChangeSummary[],
): Promise<void> {
  const doc: IndexDoc = { schemaVersion: 1, turns };
  await workspace.process.docs.write(indexKey(workspace, sessionId), JSON.stringify(doc));
}

/** 记下一轮；超出保留轮数时删掉最旧的那几轮。 */
export async function saveTurnChange(
  workspace: WorkspaceContext,
  sessionId: string,
  record: TurnChangeRecord,
): Promise<void> {
  await workspace.process.docs.write(
    recordKey(workspace, sessionId, record.runId),
    JSON.stringify(record),
  );
  const previous = (await listTurnChanges(workspace, sessionId)).filter(
    (turn) => turn.runId !== record.runId,
  );
  const turns = [...previous, summaryOf(record)];
  const evicted = turns.slice(0, Math.max(0, turns.length - KEEP_TURNS));
  await writeIndex(workspace, sessionId, turns.slice(evicted.length));
  for (const turn of evicted) {
    await workspace.process.docs.delete(recordKey(workspace, sessionId, turn.runId));
  }
}

/** 撤销 / 重新应用之后改这一轮的状态。 */
export async function updateTurnChangeState(
  workspace: WorkspaceContext,
  sessionId: string,
  record: TurnChangeRecord,
  state: TurnChangeState,
): Promise<TurnChangeRecord> {
  const next: TurnChangeRecord = { ...record, state };
  await workspace.process.docs.write(
    recordKey(workspace, sessionId, record.runId),
    JSON.stringify(next),
  );
  const turns = (await listTurnChanges(workspace, sessionId)).map((turn) =>
    turn.runId === record.runId ? summaryOf(next) : turn,
  );
  await writeIndex(workspace, sessionId, turns);
  return next;
}
