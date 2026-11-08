/**
 * 成功轮次把过程收进顶部摘要，但最终答复始终直接可见。
 *
 * 这里测的是信息架构与交互，不断言文案或样式：摘要是否存在、默认是否收起、最终正文
 * 是否在摘要之后、展开后原过程是否重新可达，以及非成功状态是否保持实时过程。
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

function successfulTurn(): TranscriptState {
  return stateOf([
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
    {
      id: 'answer-1',
      kind: 'text',
      frozen: true,
      seq: 3,
      text: '最终答复',
      durationMs: 8_000,
      runStatus: 'ok',
    },
  ]);
}

function session(phase: UiSession['phase']): UiSession {
  return { sessionId: 's1', workspaceId: 'w1', phase, pendingRequests: [] };
}

describe('助手消息完成后收敛过程', () => {
  it('历史结算按运行标识补回，跳过没有对应运行的助手块', () => {
    const transcript = stateOf([
      { id: 'older', kind: 'think', text: 'older', frozen: true, seq: 1, runId: 'older' },
      { id: 'user-1', kind: 'text', role: 'user', frozen: true, seq: 2, runId: 'done' },
      { id: 'done', kind: 'think', text: 'done', frozen: true, seq: 3, runId: 'done' },
      { id: 'user-2', kind: 'text', role: 'user', frozen: true, seq: 4, runId: 'active' },
      { id: 'active', kind: 'think', text: 'active', frozen: true, seq: 5, runId: 'active' },
    ]);
    const earlierFinishedAt = Date.parse('2026-11-03T03:47:21.556Z');
    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={session('running')}
        historicalRunIds={['missing', 'other', 'done']}
        historicalStatuses={['ok', 'error', 'ok']}
        historicalDurations={[undefined, undefined, 58_471]}
        historicalFinishedAts={[undefined, undefined, earlierFinishedAt]}
        files={[{ owner: 'fixture', id: 'one', name: 'one.md', bytes: 1, runId: 'done' }]}
      />,
    );
    const done = container.querySelector('[data-outline-target="done"]');
    const active = container.querySelector('[data-outline-target="active"]');
    expect(active?.getAttribute('data-turn-state')).toBe('thinking');
    expect(active?.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(active?.querySelector('[data-assistant-duration]')).toBeNull();
    expect(active?.querySelector('[data-assistant-at]')).toBeNull();
    expect(active?.querySelector('[data-session-file-card]')).toBeNull();
    expect(done?.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(
      done?.querySelector('[data-assistant-duration]')?.getAttribute('data-assistant-duration'),
    ).toBe('58471');
    expect(done?.querySelector('[data-assistant-at]')?.getAttribute('data-assistant-at')).toBe(
      String(earlierFinishedAt),
    );
    expect(done?.querySelector('[data-session-file-card="one"]')).not.toBeNull();
  });

  it.each([
    { statuses: ['ok', 'error'], completedAnswer: '第一轮答复', completedDuration: 1_000 },
    { statuses: ['error', 'ok'], completedAnswer: '第二轮答复', completedDuration: 2_000 },
  ])(
    '首句前过程块不占独立运行序号：$statuses',
    ({ statuses, completedAnswer, completedDuration }) => {
      const transcript = stateOf([
        {
          id: 'prelude-view',
          kind: 'view',
          frozen: true,
          seq: 1,
          pluginOwner: 'example-owner',
          view: presentationOf({ title: '准备工作', blocks: [{ kind: 'text', text: '准备完成' }] }),
        },
        {
          id: 'prelude-notice',
          kind: 'notice',
          frozen: true,
          seq: 2,
          status: 'info',
          text: '准备过程',
        },
        { id: 'user-1', kind: 'text', role: 'user', frozen: true, seq: 3, text: '第一轮问题' },
        { id: 'think-1', kind: 'think', frozen: true, seq: 4, text: '第一轮过程' },
        { id: 'answer-1', kind: 'text', frozen: true, seq: 5, text: '第一轮答复' },
        { id: 'user-2', kind: 'text', role: 'user', frozen: true, seq: 6, text: '第二轮问题' },
        { id: 'think-2', kind: 'think', frozen: true, seq: 7, text: '第二轮过程' },
        { id: 'answer-2', kind: 'text', frozen: true, seq: 8, text: '第二轮答复' },
      ]);
      const { container } = render(
        <TranscriptPane
          transcript={transcript}
          session={session('idle')}
          historicalStatuses={statuses}
          historicalDurations={[1_000, 2_000]}
        />,
      );
      const answerTurn = [...container.querySelectorAll('article[data-role="assistant"]')].find(
        (article) => article.textContent?.includes(completedAnswer),
      );
      const otherAnswer = completedAnswer === '第一轮答复' ? '第二轮答复' : '第一轮答复';
      const otherTurn = [...container.querySelectorAll('article[data-role="assistant"]')].find(
        (article) => article.textContent?.includes(otherAnswer),
      );
      const preludeTurn = container.querySelector('article[data-role="assistant"]');
      expect(answerTurn?.querySelector('[data-turn-process-summary]')).not.toBeNull();
      expect(
        answerTurn
          ?.querySelector('[data-assistant-duration]')
          ?.getAttribute('data-assistant-duration'),
      ).toBe(String(completedDuration));
      expect(answerTurn?.querySelector('[data-row="text"]')).not.toBeNull();
      expect(otherTurn?.querySelector('[data-turn-process-summary]')).toBeNull();
      expect(preludeTurn?.querySelector('[data-turn-process-summary]')).toBeNull();
    },
  );

  it('首句前已有正文答复时仍保留它自己的运行序号', () => {
    const transcript = stateOf([
      { id: 'prelude-answer', kind: 'text', frozen: true, seq: 1, text: '先行答复' },
      { id: 'user-1', kind: 'text', role: 'user', frozen: true, seq: 2, text: '新问题' },
      { id: 'think-1', kind: 'think', frozen: true, seq: 3, text: '处理新问题' },
      { id: 'answer-1', kind: 'text', frozen: true, seq: 4, text: '新答复' },
    ]);
    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={session('idle')}
        historicalStatuses={['error', 'ok']}
      />,
    );
    const answerTurn = [...container.querySelectorAll('article[data-role="assistant"]')].find(
      (article) => article.textContent?.includes('新答复'),
    );
    expect(answerTurn?.querySelector('[data-turn-process-summary]')).not.toBeNull();
  });

  it('首句前过程卡不会让多轮会话的最后一次成功结局越界', () => {
    const rows: GuiRow[] = [
      {
        id: 'prelude-view',
        kind: 'view',
        frozen: true,
        seq: 1,
        pluginOwner: 'example-owner',
        view: presentationOf({ title: '准备工作', blocks: [{ kind: 'text', text: '准备完成' }] }),
      },
    ];
    for (let index = 0; index < 6; index += 1) {
      const seq = index * 3 + 2;
      rows.push(
        { id: `user-${index}`, kind: 'text', role: 'user', frozen: true, seq, text: '继续处理' },
        { id: `think-${index}`, kind: 'think', frozen: true, seq: seq + 1, text: '处理中' },
        { id: `answer-${index}`, kind: 'text', frozen: true, seq: seq + 2, text: `答复 ${index}` },
      );
    }
    const { container } = render(
      <TranscriptPane
        transcript={stateOf(rows)}
        session={session('idle')}
        historicalStatuses={['error', 'error', 'error', 'error', 'error', 'ok']}
      />,
    );
    const answerTurns = [...container.querySelectorAll('article[data-role="assistant"]')].filter(
      (article) => article.querySelector('[data-row="text"]') !== null,
    );
    expect(answerTurns).toHaveLength(6);
    expect(
      answerTurns
        .slice(0, -1)
        .every((turn) => turn.querySelector('[data-turn-process-summary]') === null),
    ).toBe(true);
    expect(answerTurns.at(-1)?.querySelector('[data-turn-process-summary]')).not.toBeNull();
  });

  it('成功轮次先显示默认收起的过程摘要，再显示最终答复', () => {
    const { container } = render(
      <TranscriptPane transcript={successfulTurn()} session={session('idle')} />,
    );

    const summary = container.querySelector('[data-turn-process-summary]');
    const answer = container.querySelector('[data-row="text"][data-role="assistant"]');

    expect(summary?.getAttribute('aria-expanded')).toBe('false');
    expect(summary?.getAttribute('data-process-count')).toBe('2');
    expect(container.querySelector('[data-turn-process-content]')).toBeNull();
    expect(answer).not.toBeNull();
    expect(
      (summary as Element).compareDocumentPosition(answer as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('结算明确成功但没有耗时时仍收起过程', () => {
    const rows: readonly GuiRow[] = [
      ...successfulTurn().rows.slice(0, -1),
      { id: 'answer-1', kind: 'text', frozen: true, seq: 3, text: '最终答复' },
    ];
    const { container } = render(
      <TranscriptPane
        transcript={stateOf(rows)}
        session={session('idle')}
        historicalStatuses={['ok']}
      />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(container.querySelector('[data-assistant-duration]')).toBeNull();
  });

  it('穿插其他发言者后，下一轮仍取得自己的完成状态', () => {
    const transcript = stateOf([
      { id: 'user-1', kind: 'text', role: 'user', frozen: true, seq: 1, text: '先检查' },
      { id: 'host-1', kind: 'text', frozen: true, seq: 2, text: '已检查' },
      { id: 'user-2', kind: 'text', role: 'user', frozen: true, seq: 3, text: '继续处理' },
      {
        id: 'foreign-2',
        kind: 'text',
        frozen: true,
        seq: 4,
        text: '外部反馈',
        speaker: '协作者',
        runId: 'foreign-run',
      },
      { id: 'think-2', kind: 'think', frozen: true, seq: 5, text: '正在处理' },
      {
        id: 'tool-2',
        kind: 'tool',
        callId: 'c2',
        name: 'Read',
        frozen: true,
        seq: 6,
        status: 'completed',
      },
      { id: 'answer-2', kind: 'text', frozen: true, seq: 7, text: '最终答复' },
    ]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={session('idle')}
        historicalDurations={[1_000, 2_000]}
        historicalStatuses={['ok', 'ok']}
      />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(
      container.querySelector('[data-row="text"][data-role="assistant"]')?.textContent,
    ).toContain('已检查');
  });

  it('展开摘要后，思考与工具过程重新可达，最终答复仍只出现一份', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TranscriptPane transcript={successfulTurn()} session={session('idle')} />,
    );

    await user.click(container.querySelector('[data-turn-process-summary]') as HTMLElement);

    const content = container.querySelector('[data-turn-process-content]');
    expect(content).not.toBeNull();
    expect(content?.querySelector('[data-row="think"]')).not.toBeNull();
    expect(content?.querySelector('[data-row="tool"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-row="text"][data-role="assistant"]')).toHaveLength(1);
  });

  it('运行中的轮次不显示完成摘要，过程继续直接可见', () => {
    const live = stateOf([
      { id: 'think-1', kind: 'think', frozen: false, seq: 1, text: '正在检查' },
      {
        id: 'tool-1',
        kind: 'tool',
        callId: 'c1',
        name: 'Read',
        frozen: false,
        seq: 2,
        status: 'running',
      },
    ]);

    const { container } = render(<TranscriptPane transcript={live} session={session('running')} />);

    expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(container.querySelector('[data-row="think"]')).not.toBeNull();
    expect(container.querySelector('[data-row="tool"]')).not.toBeNull();
  });

  it.each(['running', 'queued', 'needs-input'] as const)(
    '相位已是下一次运行（%s）、用户那一句还没进转录时，收场的轮次保持收起',
    (phase) => {
      const { container } = render(
        <TranscriptPane transcript={successfulTurn()} session={session(phase)} />,
      );

      expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
      expect(container.querySelector('[data-row="tool"]')).toBeNull();
    },
  );

  it('结算之后到的是同一次运行的迟到帧时，这一块仍算已收场', () => {
    const late = stateOf([
      ...successfulTurn().rows.map((row) => ({ ...row, runId: 'r1' })),
      {
        id: 'tool-late',
        kind: 'tool',
        callId: 'c9',
        name: 'Read',
        frozen: true,
        seq: 4,
        runId: 'r1',
      },
    ]);

    const { container } = render(<TranscriptPane transcript={late} session={session('running')} />);

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(container.querySelector('[data-row="tool"]')).toBeNull();
  });

  it('回放的轮次结局来自记账时同样保持收起', () => {
    const replayed = stateOf(
      successfulTurn().rows.map((row) => ({
        ...row,
        durationMs: undefined,
        runStatus: undefined,
      })),
    );

    const { container } = render(
      <TranscriptPane
        transcript={replayed}
        session={session('running')}
        historicalStatuses={['ok']}
      />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).not.toBeNull();
    expect(container.querySelector('[data-row="tool"]')).toBeNull();
  });

  it('结算之后出现另一运行的行：上一轮收起，新运行保持展开', () => {
    const resumed = stateOf([
      ...successfulTurn().rows.map((row) => ({ ...row, runId: 'r1' })),
      {
        id: 'tool-2',
        kind: 'tool',
        callId: 'c2',
        name: 'Read',
        frozen: false,
        seq: 4,
        status: 'running',
        runId: 'r2',
      },
    ]);

    const { container } = render(
      <TranscriptPane transcript={resumed} session={session('running')} />,
    );

    const active = container.querySelector('[data-turn-state="thinking"]');
    expect(active).not.toBeNull();
    expect(active?.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(active?.querySelector('[data-row="tool"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-turn-process-summary]')).toHaveLength(1);
  });

  it('收场之后的运行失败仍按失败呈现，不被当成上一次运行的收尾', () => {
    const { container } = render(
      <TranscriptPane transcript={successfulTurn()} session={session('error')} />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
  });

  it('仍有待处理请求时不收起过程或请求入口', () => {
    const transcript = stateOf([
      {
        id: 'tool-1',
        kind: 'tool',
        callId: 'c1',
        name: 'Read',
        frozen: true,
        seq: 1,
        status: 'completed',
        durationMs: 1_000,
      },
      {
        id: 'request-1',
        kind: 'request',
        frozen: false,
        seq: 2,
        requestType: 'input',
        originalRequest: { type: 'input', prompt: '请选择' } as never,
      },
    ]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={{ ...session('needs-input'), pendingRequests: [{ id: 'request-1' } as never] }}
      />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(container.querySelector('[data-row="tool"]')).not.toBeNull();
    expect(container.querySelector('[data-request="request-1"]')).not.toBeNull();
  });

  it('失败收场不显示已完成摘要，错误保持直接可见', () => {
    const transcript = stateOf([
      {
        id: 'tool-1',
        kind: 'tool',
        callId: 'c1',
        name: 'Read',
        frozen: true,
        seq: 1,
        status: 'failed',
      },
      {
        id: 'notice-1',
        kind: 'notice',
        frozen: true,
        seq: 2,
        status: 'error',
        text: '读取失败',
        durationMs: 1_000,
      },
    ]);

    const { container } = render(
      <TranscriptPane transcript={transcript} session={session('error')} />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(container.querySelector('[data-notice-level="error"]')).not.toBeNull();
  });

  it('没有过程记录的成功轮次不渲染空摘要', () => {
    const transcript = stateOf([
      { id: 'answer-1', kind: 'text', frozen: true, seq: 1, text: '直接回答' },
    ]);

    const { container } = render(
      <TranscriptPane transcript={transcript} session={session('idle')} />,
    );

    expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(container.querySelector('[data-row="text"][data-role="assistant"]')).not.toBeNull();
  });
});
