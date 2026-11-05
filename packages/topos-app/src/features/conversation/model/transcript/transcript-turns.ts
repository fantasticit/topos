import type { GuiRow, TranscriptBlock } from './transcript-types.js';

/*
 * 补上 `speaker` 的那一份按原行记住：分块每帧都跑，每次现造一份会让另一位发言者那几轮的
 * 行每帧换身份，转录里 `memo` 过的过程卡就在那几轮上失效。原行被丢掉，这一格跟着回收。
 */
const WITH_SPEAKER = new WeakMap<GuiRow, GuiRow>();

function withSpeaker(original: GuiRow, speaker: string): GuiRow {
  const cached = WITH_SPEAKER.get(original);
  if (cached !== undefined && cached.speaker === speaker) {
    return cached;
  }
  const row = { ...original, speaker };
  WITH_SPEAKER.set(original, row);
  return row;
}

export function groupTurns(rows: readonly GuiRow[]): readonly TranscriptBlock[] {
  /*
   * 块里的行数组是**这一趟自己造的**，就地 `push`。从前每追加一行都把整块抄一遍，
   * 一轮里的行数上是平方级：单轮 3000 行约 3ms，而这一步随转录每帧跑两遍。
   */
  const blocks: ({ kind: 'user'; row: GuiRow } | { kind: 'assistant'; rows: GuiRow[] })[] = [];
  const speakers = new Map(
    rows.flatMap((row) => (row.runId && row.speaker ? [[row.runId, row.speaker] as const] : [])),
  );
  let assistantRunId: string | undefined;
  for (const original of rows) {
    const speaker =
      original.speaker ??
      (original.kind !== 'text' && original.runId ? speakers.get(original.runId) : undefined);
    const row =
      speaker === undefined || speaker === original.speaker
        ? original
        : withSpeaker(original, speaker);
    if (row.role === 'user') {
      blocks.push({ kind: 'user', row });
      assistantRunId = undefined;
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (
      last?.kind === 'assistant' &&
      last.rows[0]?.speaker === row.speaker &&
      (assistantRunId === undefined || row.runId === undefined || assistantRunId === row.runId)
    ) {
      last.rows.push(row);
      assistantRunId ??= row.runId;
    } else {
      blocks.push({ kind: 'assistant', rows: [row] });
      assistantRunId = row.runId;
    }
  }
  return blocks;
}
