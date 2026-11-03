/**
 * **插件卡还在跑的时候，这一轮别说「已完成」。**
 *
 * 插件派出去的那段过程常常比父代理那次运行活得久：运行早早收尾、相位落 `idle` 是对的（`submit`
 * 的门闩挂在相位上），而卡上的活动摘要还写着在跑。所以「这一轮还有没有活儿在走」由界面自己从行里
 * 看：转录卡（命名空间、非 `placement: 'activity'`）带 `activity.status ∈ {running, pending, blocked}`
 * 时，这一轮落 `awaiting-activity`；这样的卡也算过程还在走，轮次不收进过程摘要。
 *
 * 读的是 `data-turn-state` 闭集里那个值，不是屏幕上那句话（`topos/no-presentation-assertion`）。
 * 夹具是中性合成 owner，帧走生产里同一条 `applyFrame`。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import type { UiSession } from '@/features/conversation/model/session.js';
import type {
  GuiRow,
  TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

import { FIXTURE_OWNER, pluginFrameOf, rowsOfFrames } from '../../../fixtures/plugin-activity.js';

afterEach(cleanup);

const IDLE: UiSession = { sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] };

function card(
  seq: number,
  key: string,
  status: string | undefined,
  extra: Record<string, unknown> = {},
): ServerFrame {
  return pluginFrameOf(seq, pluginEventType(FIXTURE_OWNER, 'card'), {
    title: `合成条目 ${key}`,
    key,
    ...(status === undefined ? {} : { activity: { kindLabel: '合成条目', status } }),
    blocks: [{ kind: 'text', text: '进行中的说明' }],
    ...extra,
  });
}

function stateOf(rows: readonly GuiRow[]): TranscriptState {
  return { lastSeq: rows.at(-1)?.seq ?? 0, seen: new Set<string>(), rows };
}

/** 一轮本该能收进摘要的成功轮次：思考、工具、插件卡、带墙钟的最终答复。 */
function turnWith(frames: readonly ServerFrame[]): TranscriptState {
  const before: GuiRow[] = [
    { id: 'think-1', kind: 'think', frozen: true, seq: 1, text: '先检查现有结构' },
    {
      id: 'tool-1',
      kind: 'tool',
      callId: 'c1',
      name: 'Read',
      frozen: true,
      seq: 2,
      preview: '读取组件',
      status: 'completed',
    },
  ];
  const rows = rowsOfFrames(frames, before);
  return stateOf([
    ...rows,
    {
      id: 'answer-1',
      kind: 'text',
      frozen: true,
      seq: 99,
      text: '最终答复',
      durationMs: 8_000,
      runStatus: 'ok',
    },
  ]);
}

function turnStateOf(root: ParentNode): string | null {
  return (
    root.querySelector('article[data-role="assistant"]')?.getAttribute('data-turn-state') ?? null
  );
}

function paint(transcript: TranscriptState) {
  return render(<TranscriptPane transcript={transcript} session={IDLE} />).container;
}

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as unknown as ServerFrame;
}

describe('还在跑的插件卡让这一轮保持未收场', () => {
  it.each(['running', 'pending', 'blocked'])('活动摘要是 %s 时落 awaiting-activity', (status) => {
    const container = paint(turnWith([card(3, 'a', status)]));

    expect(turnStateOf(container)).toBe('awaiting-activity');
  });

  it('活动摘要到了终态就照常收口', () => {
    const container = paint(turnWith([card(3, 'a', 'running'), card(4, 'a', 'done')]));

    expect(turnStateOf(container)).toBe('settled');
  });

  it('没有活动摘要的卡不影响这一轮', () => {
    const container = paint(turnWith([card(3, 'a', undefined)]));

    expect(turnStateOf(container)).toBe('settled');
  });

  it('只喂活动面板的那种（placement: activity）不扣住转录里的这一轮', () => {
    const container = paint(turnWith([card(3, 'a', 'running', { placement: 'activity' })]));

    expect(turnStateOf(container)).toBe('settled');
  });

  it('两张卡只收尾了一张，仍然不算完', () => {
    const container = paint(
      turnWith([card(3, 'a', 'running'), card(4, 'b', 'running'), card(5, 'a', 'done')]),
    );

    expect(turnStateOf(container)).toBe('awaiting-activity');
  });
});

describe('还在跑的插件卡算过程还在走', () => {
  it('轮次不收进过程摘要；卡收尾之后才收', () => {
    const flying = paint(turnWith([card(3, 'a', 'running')]));
    expect(flying.querySelector('[data-turn-process-summary]')).toBeNull();
    cleanup();

    // 区分力证明：同一轮、卡收尾之后，摘要确实出现。
    const settled = paint(turnWith([card(3, 'a', 'running'), card(4, 'a', 'done')]));
    expect(settled.querySelector('[data-turn-process-summary]')).not.toBeNull();
  });
});

/**
 * 条目块只认 `running` 标记（用户 2026-10-30 裁决）：待办、受阻不是
 * 「过程还在走」，成功结束的一轮照常收进摘要；只有卡还声明有一项在跑才扣住。判据只看闭集标记，不认插件。
 */
function itemsCard(seq: number, marks: readonly string[]): ServerFrame {
  return pluginFrameOf(seq, pluginEventType(FIXTURE_OWNER, 'card'), {
    title: '合成清单',
    key: 'list',
    blocks: [
      {
        kind: 'items',
        items: marks.map((mark, index) => ({
          label: `合成条目 ${String(index)}`,
          mark,
          key: `item:${String(index)}`,
        })),
      },
    ],
  });
}

describe('条目块只有在跑的标记才扣住过程摘要', () => {
  it('只剩已完成与待办 / 受阻：这一轮照常收进摘要', () => {
    const container = paint(turnWith([itemsCard(3, ['done', 'pending', 'blocked'])]));

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
  });

  it('还有一项在跑：不收进摘要', () => {
    const container = paint(turnWith([itemsCard(3, ['done', 'running'])]));

    expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
  });
});

describe('单个工具失败后的过程收纳', () => {
  function failedToolTurn(withNotice: boolean): TranscriptState {
    const frames = [
      itemsCard(1, ['running', 'pending']),
      event(2, { type: 'tool.started', callId: 'image-1', kind: 'other', name: 'generate' }),
      event(3, {
        type: 'tool.finished',
        callId: 'image-1',
        kind: 'other',
        name: 'generate',
        status: 'error',
      }),
      ...(withNotice
        ? [event(4, { type: 'notice', level: 'error', code: 'TOOL_FAILED', message: '生成失败' })]
        : []),
      itemsCard(5, ['done', 'running']),
      itemsCard(6, ['done', 'blocked']),
      event(7, { type: 'message.delta', channel: 'answer', text: '交付说明' }),
      event(8, { type: 'run.finished', status: 'ok' }),
    ];
    return stateOf(rowsOfFrames(frames));
  }

  it('只有失败工具行时，成功轮次仍能收纳', () => {
    const container = paint(failedToolTurn(false));

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
  });

  it('失败工具产生错误级告示时，成功轮次仍应收纳过程', async () => {
    const transcript = failedToolTurn(true);
    expect(transcript.rows.find((row) => row.kind === 'tool')?.frozen).toBe(true);
    expect(transcript.rows.find((row) => row.runStatus !== undefined)?.runStatus).toBe('ok');
    const container = paint(transcript);

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(container.querySelector('[data-row="tool"]')).toBeNull();
    expect(container.querySelector('[data-notice-level="error"]')).not.toBeNull();
    await userEvent
      .setup()
      .click(container.querySelector('[data-turn-process-summary]') as HTMLElement);
    const content = container.querySelector('[data-turn-process-content]');
    expect(content?.querySelector('[data-row="tool"]')).not.toBeNull();
    expect(content?.querySelector('[data-presentation-item][data-mark="blocked"]')).not.toBeNull();
  });
});
