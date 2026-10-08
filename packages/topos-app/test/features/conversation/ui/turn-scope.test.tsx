/**
 * **产物与任务清单跟着轮次走。**
 *
 * 用户报的现象：同一个对话里，上一轮产出的文件与上一轮那份任务清单，会一直挂在
 * 最新一轮的末尾——看起来像"这一轮又产出了一遍"。
 *
 * 两条根因不同：
 *
 *  1. **产物根本不在转录里**。它从资料库按会话查出来（`sessionArtifactsOf`），再整批
 *     挂到最后一个助手块上——那按定义就是"永远跟着最新一轮"。而协议里明明有
 *     `artifact.published`（带 `origin.runId`），命令行早就消费了它，只有桌面端没接。
 *  2. **任务清单被基线帧挪走**。每次运行都新建一个发布器（`publishingWorkStore`），
 *     该轮第一次读写会发一帧 `reset` 基线；而投影在 `reset` 时把所有任务行删掉、
 *     再把新集合**追加到末尾**，于是整份清单跳到了最新一轮。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

function frame(seq: number, event: object, runId = 'r1'): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as never;
}

function fold(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

/** 第 n 个助手块（从 0 数）。轮次归属就是"落在哪一块里"。 */
function turnAt(index: number): Element | undefined {
  return [...document.querySelectorAll('article[data-role="assistant"]')][index];
}

const ARTIFACT = {
  id: 'a1',
  name: 'review.md',
  kind: 'document',
  mediaType: 'text/markdown',
  bytes: 8421,
  digest: 'sha256-1',
  createdAt: 1,
  labels: [],
  origin: { runId: 'r1' },
  locator: 'blob://a1',
};

describe('产物跟着轮次走', () => {
  it('落在产出它的那一轮，而不是最新那一轮', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      frame(2, { type: 'artifact.published', artifact: ARTIFACT }),
      frame(3, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '再改一版' }),
      frame(4, { type: 'message.delta', channel: 'answer', text: '改完了' }, 'r2'),
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    expect(turnAt(0)?.querySelector('[data-artifact-card="a1"]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-artifact-card="a1"]')).toBeNull();
  });

  it('同一件产物只画一次——重连重放会把同一条再送一遍', () => {
    const published = frame(2, { type: 'artifact.published', artifact: ARTIFACT });
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      published,
      { ...published, seq: 5 } as ServerFrame,
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    expect(document.querySelectorAll('[data-artifact-card="a1"]')).toHaveLength(1);
  });

  it('同一轮的产物收进一条紧凑文件栏，不再各占一张卡', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      frame(2, { type: 'artifact.published', artifact: ARTIFACT }),
      frame(3, {
        type: 'artifact.published',
        artifact: { ...ARTIFACT, id: 'a2', name: 'research.pdf', digest: 'sha256-2' },
      }),
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    const shelf = turnAt(0)?.querySelector('[data-artifact-shelf]');
    expect(shelf).not.toBeNull();
    expect(shelf?.querySelectorAll('[data-artifact-card]')).toHaveLength(2);
  });

  it('历史回放按资料库里的运行归属把产物放回对应轮次', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '第一轮完成' }),
      frame(2, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '继续' }),
      frame(3, { type: 'message.delta', channel: 'answer', text: '第二轮完成' }),
    ]);
    const library = [
      {
        id: 'a1',
        name: 'first.md',
        kind: 'document',
        status: 'available',
        bytes: 10,
        createdAt: 1,
        mediaType: 'text/markdown',
        sessionId: 's1',
        runId: 'original-r1',
      },
      {
        id: 'a2',
        name: 'second.md',
        kind: 'document',
        status: 'available',
        bytes: 20,
        createdAt: 2,
        mediaType: 'text/markdown',
        sessionId: 's1',
        runId: 'original-r2',
      },
    ];

    render(
      <TranscriptPane
        transcript={state}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        library={library}
        historicalRunIds={['original-r1', 'original-r2']}
      />,
    );

    expect(turnAt(0)?.querySelector('[data-artifact-card="a1"]')).not.toBeNull();
    expect(turnAt(0)?.querySelector('[data-artifact-card="a2"]')).toBeNull();
    expect(turnAt(1)?.querySelector('[data-artifact-card="a2"]')).not.toBeNull();
  });

  it('长对话截掉早期轮次后，窗口内产物仍按完整历史的运行归属定位', () => {
    const currentRows = Array.from({ length: 400 }, (_, index) => ({
      id: `current-${String(index)}`,
      kind: 'text' as const,
      frozen: true,
      seq: index + 3,
      text: `当前轮 ${String(index)}`,
    }));
    const state: TranscriptState = {
      lastSeq: 402,
      seen: new Set<string>(),
      rows: [
        { id: 'old', kind: 'text', frozen: true, seq: 1, text: '早期轮次' },
        {
          id: 'separator',
          kind: 'text',
          frozen: true,
          seq: 2,
          role: 'user',
          text: '继续',
        },
        ...currentRows,
      ],
    };
    const library = [
      {
        id: 'old-artifact',
        name: 'old.md',
        kind: 'document',
        status: 'available',
        bytes: 10,
        createdAt: 1,
        mediaType: 'text/markdown',
        sessionId: 's1',
        runId: 'original-r1',
      },
      {
        id: 'current-artifact',
        name: 'current.md',
        kind: 'document',
        status: 'available',
        bytes: 20,
        createdAt: 2,
        mediaType: 'text/markdown',
        sessionId: 's1',
        runId: 'original-r2',
      },
    ];

    render(
      <TranscriptPane
        transcript={state}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        library={library}
        historicalRunIds={['original-r1', 'original-r2']}
      />,
    );

    expect(document.querySelector('[data-artifact-card="current-artifact"]')).not.toBeNull();
    expect(document.querySelector('[data-artifact-card="old-artifact"]')).toBeNull();
  });

  it('窗口从同一助手轮次中间截断时，该轮产物不会因块首行变化而消失', () => {
    const rows = Array.from({ length: 401 }, (_, index) => ({
      id: `same-turn-${String(index)}`,
      kind: 'text' as const,
      frozen: true,
      seq: index + 1,
      text: `同一轮 ${String(index)}`,
    }));
    const state: TranscriptState = { lastSeq: 401, seen: new Set<string>(), rows };

    render(
      <TranscriptPane
        transcript={state}
        session={{
          sessionId: 's1',
          workspaceId: 'w1',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: {},
        }}
        library={[
          {
            id: 'same-turn-artifact',
            name: 'same-turn.md',
            kind: 'document',
            status: 'available',
            bytes: 10,
            createdAt: 1,
            mediaType: 'text/markdown',
            sessionId: 's1',
            runId: 'original-r1',
          },
        ]}
        historicalRunIds={['original-r1']}
      />,
    );

    expect(document.querySelector('[data-artifact-card="same-turn-artifact"]')).not.toBeNull();
  });
});

describe('任务清单跟着轮次走', () => {
  const item = (patch: Record<string, unknown> = {}) => ({
    id: 'w1',
    title: '把各类行列成矩阵',
    status: 'in_progress',
    ...patch,
  });

  it('新一轮的基线帧不把上一轮的清单挪到最新一轮', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '开工' }),
      frame(2, unknownAgentEvent(WORK_DELTA_EVENT, { type: WORK_DELTA_EVENT, added: [item()] })),
      frame(3, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '接着做' }),
      frame(4, { type: 'message.delta', channel: 'answer', text: '继续' }, 'r2'),
      // 新一轮第一次读工作项 → 发一帧基线（`publishingWorkStore` 的 `baselineSent`）
      frame(
        5,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          reset: true,
          added: [item()],
        }),
        'r2',
      ),
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    // 判据是**那张卡在哪一块**：清单本身是跨轮的活对象，会更新，但它不该换位置。
    expect(turnAt(0)?.querySelector('[data-task-list]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-task-list]')).toBeNull();
  });

  it('基线帧仍然是基线：不在新集合里的项要消失', () => {
    const state = fold([
      frame(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [item(), item({ id: 'w2', title: '跑变异检验' })],
        }),
      ),
      frame(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          reset: true,
          added: [item()],
        }),
      ),
    ]);

    const ids = state.rows.filter((row) => row.kind === 'task').map((row) => row.id);
    expect(ids).toEqual(['task-w1']);
  });

  it('基线帧带来的状态更新照旧生效——位置不动不等于内容不动', () => {
    const state = fold([
      frame(1, unknownAgentEvent(WORK_DELTA_EVENT, { type: WORK_DELTA_EVENT, added: [item()] })),
      frame(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          reset: true,
          added: [item({ status: 'done' })],
        }),
      ),
    ]);

    // 断言投影层：全部干完的清单在界面上是收起的，DOM 里本来就没有那一项。
    expect(state.rows.find((row) => row.id === 'task-w1')?.status).toBe('done');
  });
});
