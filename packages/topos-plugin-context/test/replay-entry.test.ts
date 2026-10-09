/**
 * 压缩三条事件在诊断页上的通用 `presented` 条目（硬切 C1，design §23.3 / §23.8 U5）。
 *
 * 平台不再有压缩专用的回放条目：本包把三条事件投影成「标签 + 标题 · 摘要 · 状态 + 正文」
 * 的通用描述；本包停用时平台降为通用条目，不丢行、不猜语义。
 */
import { describe, expect, it } from 'vitest';
import { foldSessionReplay } from '@core/observability/replay';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';

import {
  COMPACTION_FINISHED_EVENT,
  COMPACTION_STARTED_EVENT,
  COMPACTION_SUMMARY_EVENT,
  compactionFinishedEvent,
  compactionFinishedReplayEntry,
  compactionStartedEvent,
  compactionStartedReplayEntry,
  compactionSummaryEvent,
  compactionSummaryReplayEntry,
} from '@/events';

const STARTED = compactionStartedEvent({
  compactionId: 'cmp-1',
  lifecycleId: 'life-1',
  candidateSeq: 12,
  throughSeq: 10,
  instruction: '整理历史',
  audience: { runId: 'run-a' },
});

const USAGE = {
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 1,
};

function inRun(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  const all: readonly SessionEvent[] = [
    { type: 'run.model', runId: 'r1', model: 'chat-model' },
    ...events,
    { type: 'run.settled', runId: 'r1', status: 'ok', usage: USAGE, steps: 1 },
  ];
  return all.map((value, offset) => ({ seq: offset + 1, value }));
}

function ownerProjector(event: SessionEvent) {
  return (
    compactionSummaryReplayEntry(event) ??
    compactionStartedReplayEntry(event) ??
    compactionFinishedReplayEntry(event)
  );
}

describe('上下文压缩事件的观察回放', () => {
  it('摘要：标题说替换边界，摘要取正文首行，展开区是完整正文', () => {
    const text = `第一行摘要\n第二行细节`;
    expect(
      compactionSummaryReplayEntry(compactionSummaryEvent({ text, replacesThroughSeq: 12 })),
    ).toEqual({
      kind: 'presented',
      eventType: 'extension',
      extType: COMPACTION_SUMMARY_EVENT,
      owner: '@topos/plugin-context',
      display: {
        tag: '压缩摘要',
        title: '取代了第 12 条之前的对话',
        summary: '第一行摘要',
        blocks: [{ kind: 'text', text }],
      },
    });
  });

  it('摘要首行超过一行说明的上限时截断，结果不超过平台上限', () => {
    const entry = compactionSummaryReplayEntry(
      compactionSummaryEvent({ text: '字'.repeat(200), replacesThroughSeq: 3 }),
    );
    const summary = entry?.kind === 'presented' ? entry.display.summary : undefined;

    expect(summary).toBe(`${'字'.repeat(95)}…`);
    expect(summary?.length).toBe(96);
  });

  it('开始标记：边界被推移时摆出原定序号', () => {
    expect(compactionStartedReplayEntry(STARTED)).toMatchObject({
      kind: 'presented',
      extType: COMPACTION_STARTED_EVENT,
      display: {
        tag: '压缩过程',
        title: '开始',
        summary: '折叠第 10 条及之前的对话（原定第 12 条，为不切断工具调用而回退）',
      },
    });
    const unmoved = compactionStartedEvent({
      compactionId: 'cmp-2',
      lifecycleId: 'life-1',
      candidateSeq: 4,
      throughSeq: 4,
      instruction: 'i',
    });
    expect(compactionStartedReplayEntry(unmoved)).toMatchObject({
      display: { summary: '折叠第 4 条及之前的对话' },
    });
  });

  it('收场标记：结局说成中文，原因放在状态位', () => {
    expect(
      compactionFinishedReplayEntry(
        compactionFinishedEvent({
          compactionId: 'cmp-1',
          outcome: 'failed',
          reason: '端点不可用',
          summarySeq: 14,
        }),
      ),
    ).toMatchObject({
      kind: 'presented',
      extType: COMPACTION_FINISHED_EVENT,
      display: { tag: '压缩过程', title: '结束', summary: '失败', state: '端点不可用' },
    });
    expect(
      compactionFinishedReplayEntry(
        compactionFinishedEvent({ compactionId: 'cmp-1', outcome: 'abandoned' }),
      ),
    ).toMatchObject({ display: { title: '结束', summary: '残留的压缩锁已回收' } });
  });

  it('形状不对的记录不出条目，交给平台的通用降级', () => {
    const broken: SessionEvent = {
      type: 'extension',
      extType: COMPACTION_STARTED_EVENT,
      payload: { compactionId: 1 },
    };
    expect(compactionStartedReplayEntry(broken)).toBeUndefined();
    expect(compactionSummaryReplayEntry(STARTED)).toBeUndefined();
    expect(compactionFinishedReplayEntry(STARTED)).toBeUndefined();
  });

  it('owner 投影穿过平台校验后成为 presented 条目，载荷原文不透传', () => {
    const entries = foldSessionReplay(
      inRun([STARTED, compactionSummaryEvent({ text: '摘要', replacesThroughSeq: 1 })]),
      undefined,
      ownerProjector,
    ).runs[0]?.entries;

    expect(entries?.map((entry) => entry.kind)).toEqual(['presented', 'presented']);
    expect(JSON.stringify(entries)).not.toContain('整理历史');
  });

  it('owner 缺席时保留为中性记录，平台不猜测语义也不透传载荷', () => {
    const entries = foldSessionReplay(inRun([STARTED])).runs[0]?.entries;

    expect(entries).toEqual([
      { kind: 'other', seq: 2, eventType: 'extension', extType: COMPACTION_STARTED_EVENT },
    ]);
  });
});
