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
  it('成功轮次默认收起过程，最终答复直接位于摘要之后', () => {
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
