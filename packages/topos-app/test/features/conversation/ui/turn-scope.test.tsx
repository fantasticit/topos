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
 *     交付事件（带 `origin.runId`），命令行早就消费了它，只有桌面端没接。
 *  2. **任务清单被下一轮的帧挪走**。清单卡现在是 owner 的键控描述符（硬切 C4），
 *     同键后到者原位替换、位置取首帧——下一轮再发一帧，卡也不该跳到最新一轮。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { transcriptFilesOf as transcriptFilesOfEntries } from '@/features/conversation/model/session-files.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';
import { publishedFileFrame } from '@/../test/fixtures/file-frames';

import { cardFrameOf } from '../../../fixtures/plugin-activity.js';
import { asFileEntries } from '@/../test/fixtures/file-entries';

const transcriptFilesOf = (rows: Parameters<typeof asFileEntries>[0], sessionId: string | null) =>
  transcriptFilesOfEntries(asFileEntries(rows), sessionId);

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
      frame(2, publishedFileFrame(ARTIFACT)),
      frame(3, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '再改一版' }),
      frame(4, { type: 'message.delta', channel: 'answer', text: '改完了' }, 'r2'),
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    expect(turnAt(0)?.querySelector('[data-session-file-card="a1"]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-session-file-card="a1"]')).toBeNull();
  });

  it('同一件产物只画一次——重连重放会把同一条再送一遍', () => {
    const published = frame(2, publishedFileFrame(ARTIFACT));
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      published,
      { ...published, seq: 5 } as ServerFrame,
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    expect(document.querySelectorAll('[data-session-file-card="a1"]')).toHaveLength(1);
  });

  it('同一轮的产物收进一条紧凑文件栏，不再各占一张卡', () => {
    const state = fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '写好了' }),
      frame(2, publishedFileFrame(ARTIFACT)),
      frame(
        3,
        publishedFileFrame({ ...ARTIFACT, id: 'a2', name: 'research.pdf', digest: 'sha256-2' }),
      ),
    ]);

    render(<TranscriptPane transcript={state} session={undefined} />);

    const shelf = turnAt(0)?.querySelector('[data-session-file-shelf]');
    expect(shelf).not.toBeNull();
    expect(shelf?.querySelectorAll('[data-session-file-card]')).toHaveLength(2);
  });

  it('历史回放按资料库里的运行归属把产物放回对应轮次', () => {
    const state = fold(
      [
        frame(1, { type: 'message.delta', channel: 'answer', text: '第一轮完成' }),
        frame(2, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '继续' }),
        frame(3, { type: 'message.delta', channel: 'answer', text: '第二轮完成' }),
      ].map((one) => ({ ...one, runId: 'replay-s1' })),
    );
    const rows = [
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
        files={transcriptFilesOf(rows, 's1')}
        historicalRunIds={['original-r1', 'original-r2']}
      />,
    );

    expect(turnAt(0)?.querySelector('[data-session-file-card="a1"]')).not.toBeNull();
    expect(turnAt(0)?.querySelector('[data-session-file-card="a2"]')).toBeNull();
    expect(turnAt(1)?.querySelector('[data-session-file-card="a2"]')).not.toBeNull();
  });

  it('无归属的回放提示不能取代已认领产物的助手块', () => {
    const state = fold([
      frame(1, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '开始' }),
      frame(2, { type: 'message.delta', channel: 'answer', text: '处理结果' }),
      frame(3, { type: 'notice', level: 'warn', message: '展示信息待恢复' }, 'replay-s1'),
    ]);
    render(
      <TranscriptPane
        transcript={state}
        session={undefined}
        files={[{ owner: 'fixture', id: 'report', name: 'report.md', runId: 'r1' }]}
        historicalRunIds={['r1']}
      />,
    );

    expect(turnAt(0)?.querySelector('[data-session-file-card="report"]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-session-file-card="report"]')).toBeNull();
  });

  it('长对话中早期和当前产物分别归入对应轮次', () => {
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
    const rows = [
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
        files={transcriptFilesOf(rows, 's1')}
        historicalRunIds={['original-r1', 'original-r2']}
      />,
    );

    expect(turnAt(0)?.querySelector('[data-session-file-card="old-artifact"]')).toBeInstanceOf(
      HTMLElement,
    );
    expect(turnAt(0)?.querySelector('[data-session-file-card="current-artifact"]')).toBeNull();
    expect(turnAt(1)?.querySelector('[data-session-file-card="current-artifact"]')).toBeInstanceOf(
      HTMLElement,
    );
    expect(turnAt(1)?.querySelector('[data-session-file-card="old-artifact"]')).toBeNull();
  });

  it('超长助手轮次保留首尾正文及所属产物', () => {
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
        files={transcriptFilesOf(
          [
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
          ],
          's1',
        )}
        historicalRunIds={['original-r1']}
      />,
    );

    expect(document.querySelector('[data-outline-target="same-turn-0"]')).not.toBeNull();
    expect(turnAt(0)?.querySelectorAll('[data-row="text"]')).toHaveLength(401);
    expect(document.querySelector('[data-session-file-card="same-turn-artifact"]')).not.toBeNull();
  });
});

describe('插件清单卡跟着轮次走', () => {
  /**
   * 硬切 C4 之后，清单卡是 owner 的键控描述符：同 (owner, key) 后到者整张替换先到者、
   * **位置取首帧**，跨运行同样生效。于是下一轮再来一帧同键的卡，卡不挪到最新一轮。
   */
  const items = (mark: string) => [{ key: 'item:w1', label: '把各类行列成矩阵', mark }];

  function twoTurns(): TranscriptState {
    return fold([
      frame(1, { type: 'message.delta', channel: 'answer', text: '开工' }),
      cardFrameOf(2, { key: 'run:r1', items: items('running') }, 'r1'),
      frame(3, { type: 'notice', code: 'topos.replay.user', level: 'info', message: '接着做' }),
      frame(4, { type: 'message.delta', channel: 'answer', text: '继续' }, 'r2'),
      cardFrameOf(5, { key: 'run:r1', items: items('done') }, 'r2'),
    ]);
  }

  it('下一轮同键的那一帧不把卡挪到最新一轮', () => {
    render(<TranscriptPane transcript={twoTurns()} session={undefined} />);

    // 判据是**那张卡在哪一块**：卡本身是跨轮的活对象，会更新，但它不该换位置。
    expect(turnAt(0)?.querySelector('[data-row="view"]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-row="view"]')).toBeNull();
  });

  it('位置不动不等于内容不动：同键后到的整张替换先到的', () => {
    const views = twoTurns().rows.filter((row) => row.kind === 'view');
    expect(views).toHaveLength(1);
    const block = views[0]?.view?.blocks[0];
    expect(block?.kind === 'items' ? block.items.map((item) => item.mark) : []).toEqual(['done']);
  });
});
