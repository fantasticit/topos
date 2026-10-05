import { describe, expect, it } from 'vitest';
import { foldSessionReplay } from '@core/observability/replay';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';

import {
  compactionFinishedReplayEntry,
  compactionStartedReplayEntry,
  compactionSummaryReplayEntry,
} from '@/events';

describe('上下文压缩事件的观察回放', () => {
  it('摘要的替换边界、受众与完整正文由 Context owner 投影', () => {
    expect(
      compactionSummaryReplayEntry({
        type: 'compaction.summary',
        summary: '完整摘要',
        replacesThroughSeq: 12,
        audience: { runId: 'run-a' },
      }),
    ).toEqual({
      kind: 'compaction-summary',
      text: '完整摘要',
      replacesThroughSeq: 12,
      audience: { runId: 'run-a' },
    });
  });

  it('开始标记保留候选边界、实际边界、指令与受众', () => {
    expect(
      compactionStartedReplayEntry({
        type: 'compaction.started',
        compactionId: 'cmp-1',
        lifecycleId: 'life-1',
        candidateSeq: 12,
        throughSeq: 10,
        instruction: '整理历史',
        audience: { runId: 'run-a' },
      }),
    ).toEqual({
      kind: 'compaction-lock',
      phase: 'started',
      compactionId: 'cmp-1',
      candidateSeq: 12,
      throughSeq: 10,
      instruction: '整理历史',
      audience: { runId: 'run-a' },
    });
  });

  it('收场标记保留结局、原因与摘要位置', () => {
    expect(
      compactionFinishedReplayEntry({
        type: 'compaction.finished',
        compactionId: 'cmp-1',
        outcome: 'failed',
        reason: '端点不可用',
        summarySeq: 14,
      }),
    ).toEqual({
      kind: 'compaction-lock',
      phase: 'finished',
      compactionId: 'cmp-1',
      outcome: 'failed',
      reason: '端点不可用',
      summarySeq: 14,
    });
  });

  it('owner 缺席时冻结事件保留为中性记录，不由 Core 猜测 Context 语义', () => {
    const records: readonly StoredRecord<SessionEvent>[] = [
      { seq: 1, value: { type: 'run.model', runId: 'r1', model: 'chat-model' } },
      {
        seq: 2,
        value: {
          type: 'compaction.started',
          compactionId: 'cmp-1',
          lifecycleId: 'life-1',
          candidateSeq: 1,
          throughSeq: 1,
          instruction: '整理历史',
        },
      },
      {
        seq: 3,
        value: {
          type: 'run.settled',
          runId: 'r1',
          status: 'ok',
          usage: {
            inputTokens: 1,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            turns: 1,
            wallMs: 1,
          },
          steps: 1,
        },
      },
    ];

    expect(foldSessionReplay(records).runs[0]?.entries).toEqual([
      { kind: 'other', seq: 2, eventType: 'compaction.started' },
    ]);
  });
});
