/**
 * 成功轮次把**非失败告示**与**带归属的插件结果卡**一并收进完成摘要（用户裁决 2026-10-30，
 * `topos-assistant-process-summary` design 裁决 5、6）；生成的文件留在「本轮产物」；告示不向
 * 用户显示内部码。
 *
 * 只断言结构：行在不在摘要的过程区里、产物区在不在、可见文字里有没有那一行自带的码
 * （码取自行上的 `data-notice-code`，不写字面量）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { UiSession } from '@/features/conversation/model/session.js';
import type {
  GuiRow,
  TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { presentationOf } from '@/shared/lib/presentation.js';

afterEach(cleanup);

function stateOf(rows: readonly GuiRow[]): TranscriptState {
  return { lastSeq: rows.at(-1)?.seq ?? 0, seen: new Set<string>(), rows };
}

function session(phase: UiSession['phase']): UiSession {
  return { sessionId: 's1', workspaceId: 'w1', phase, pendingRequests: [] };
}

const WARN: GuiRow = {
  id: 'notice-warn',
  kind: 'notice',
  frozen: true,
  seq: 1,
  status: 'warn',
  text: '这一轮的运行范围较宽',
  name: 'EXAMPLE_WIDE_SCOPE',
};

function successfulTurnWithCardAndWarning(): TranscriptState {
  return stateOf([
    WARN,
    {
      id: 'tool-1',
      kind: 'tool',
      callId: 'c1',
      name: 'example_tool',
      frozen: true,
      seq: 2,
      status: 'completed',
    },
    {
      id: 'card-1',
      kind: 'view',
      frozen: true,
      seq: 3,
      name: 'plugin.p_example.card',
      pluginOwner: '@example/plugin-owner',
      view: presentationOf({ title: '结果卡', blocks: [{ kind: 'text', text: '已写入' }] }),
    },
    {
      id: 'file::p_example::f1',
      kind: 'file',
      frozen: true,
      seq: 4,
      fileId: 'f1',
      name: 'result.png',
      pluginOwner: '@example/plugin-library',
    },
    {
      id: 'answer-1',
      kind: 'text',
      frozen: true,
      seq: 5,
      text: '最终答复',
      durationMs: 4_000,
      runStatus: 'ok',
    },
  ]);
}

describe('成功轮次收齐告示与插件结果卡', () => {
  it('收起时警告与结果卡都不在摘要外，产物区与最终答复直接可见', () => {
    const { container } = render(
      <TranscriptPane transcript={successfulTurnWithCardAndWarning()} session={session('idle')} />,
    );

    const summary = container.querySelector('[data-turn-process-summary]');
    expect(summary?.getAttribute('data-process-count')).toBe('3');
    expect(container.querySelector('[data-row="notice"]')).toBeNull();
    expect(container.querySelector('[data-row="view"]')).toBeNull();
    expect(container.querySelector('[data-turn-session-files]')).not.toBeNull();
    expect(container.querySelector('[data-row="text"][data-role="assistant"]')).not.toBeNull();
  });

  it('展开后警告与结果卡都在过程区里', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TranscriptPane transcript={successfulTurnWithCardAndWarning()} session={session('idle')} />,
    );

    await user.click(container.querySelector('[data-turn-process-summary]') as HTMLElement);

    const content = container.querySelector('[data-turn-process-content]');
    expect(content?.querySelector('[data-notice-level="warn"]')).not.toBeNull();
    expect(content?.querySelector('[data-row="view"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-notice-level="warn"]')).toHaveLength(1);
  });

  /*
   * 提示级与警告级同收（裁决 5 的复核结论）：级别更低的告示反而常驻摘要外说不通。
   * 两档各跑一遍，任何一档从收进摘要的级别集合里掉出去都会红。
   */
  it.each(['warn', 'info'])('只有 %s 级告示的成功轮次也收进摘要', (status) => {
    const transcript = stateOf([
      { ...WARN, status },
      { id: 'answer-1', kind: 'text', frozen: true, seq: 2, text: '答复', runStatus: 'ok' },
    ]);
    const { container } = render(
      <TranscriptPane transcript={transcript} session={session('idle')} />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(container.querySelector('[data-row="notice"]')).toBeNull();
  });
});

describe('告示不向用户显示内部码', () => {
  it.each([
    { status: 'warn', phase: 'running' as const },
    { status: 'error', phase: 'error' as const },
  ])('$status 级告示的可见文字不含行上的码', ({ status, phase }) => {
    const transcript = stateOf([{ ...WARN, status, frozen: true }]);
    const { container } = render(
      <TranscriptPane transcript={transcript} session={session(phase)} />,
    );

    const row = container.querySelector(`[data-notice-level="${status}"]`);
    const code = row?.getAttribute('data-notice-code');
    expect(code).toBeTruthy();
    expect(row?.textContent ?? '').not.toContain(code);
  });
});
