import type { GuiRow, TranscriptBlock } from './transcript-types.js';
import { historicalFileRowOf, recordKeyOf, type TranscriptFileRecord } from './transcript-files.js';

/**
 * 回放补回来的文件里属于每一轮的那些，**去掉那一轮转录里已经有的**。
 *
 * `live` 由 `dedupeIdsByRunOf` 给出：这一轮已经在屏幕上有交代的那些文件（画出来的行 +
 * 被折叠行代表的那一批）。三个时刻的理由都写在那个函数上。
 *
 * 历史回放那一档天然不受影响，但**理由不是 `runId` 对不上**：文件块走的是 agent 帧、
 * 不进会话日志，回放里压根没有文件行，集合因此为空，补行那一路照常整批挂上。
 */
export function historicalFilesByBlockOf(
  blocks: readonly TranscriptBlock[],
  indexes: ReadonlyMap<string, number>,
  historicalRunIds: readonly (string | undefined)[],
  files: readonly TranscriptFileRecord[],
  live: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, readonly GuiRow[]> {
  const byBlock = new Map<string, readonly GuiRow[]>();
  const lastBlockByRun = new Map<string, Extract<(typeof blocks)[number], { kind: 'assistant' }>>();
  for (const block of blocks) {
    const head = block.kind === 'assistant' ? block.rows[0] : undefined;
    if (head === undefined || block.kind !== 'assistant' || head.speaker !== undefined) {
      continue;
    }
    const index = indexes.get(head.id);
    const runId =
      (index === undefined ? undefined : historicalRunIds[index]) ??
      block.rows.find((row) => row.runId !== undefined)?.runId;
    if (runId !== undefined) {
      lastBlockByRun.set(runId, block);
    }
  }
  // 每次布局只扫描一次文件清单，不再让每个历史轮次扫描全部文件。
  const filesByRun = new Map<string, GuiRow[]>();
  for (const file of files) {
    const runId = file.runId;
    if (runId === undefined || !lastBlockByRun.has(runId)) {
      continue;
    }
    if (live.get(runId)?.has(recordKeyOf(file)) === true) {
      continue;
    }
    const rows = filesByRun.get(runId) ?? [];
    rows.push(historicalFileRowOf(file));
    filesByRun.set(runId, rows);
  }
  for (const [runId, block] of lastBlockByRun) {
    const rows = filesByRun.get(runId) ?? [];
    for (const row of block.rows) {
      byBlock.set(row.id, rows);
    }
  }
  return byBlock;
}
