import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';
import type { CollaborationPort } from '@/use-collaboration.js';

const collaboration: CollaborationPort = {
  participants: [
    {
      participant: { kind: 'member', id: 'researcher', sessionId: 'member-1' },
      status: 'active',
    },
  ],
  messages: [],
  loading: false,
  send: vi.fn(),
  refresh: vi.fn(),
};

afterEach(() => cleanup());

describe('Agent 面板宽度调整', () => {
  it('存在可联系 Agent 时为右侧入口保留独立操作区', () => {
    const { container } = render(
      <TranscriptPane
        transcript={{ rows: [], lastSeq: 0, seen: new Set() }}
        session={undefined}
        collaboration={collaboration}
      />,
    );

    expect(
      container
        .querySelector('[data-view="transcript"]')
        ?.getAttribute('data-collaboration-available'),
    ).toBe('true');
  });

  it('所有 Agent 均已结束时不再展示对话入口', () => {
    const { container } = render(
      <TranscriptPane
        transcript={{ rows: [], lastSeq: 0, seen: new Set() }}
        session={undefined}
        collaboration={{
          ...collaboration,
          participants: collaboration.participants.map((item) => ({
            ...item,
            status: 'ended' as const,
          })),
        }}
      />,
    );

    expect(screen.queryByRole('button', { name: /打开 Agent 对话/u })).toBeNull();
    expect(
      container
        .querySelector('[data-view="transcript"]')
        ?.getAttribute('data-collaboration-available'),
    ).toBe('false');
  });

  it('拖动分隔条调整宽度，方向键可继续微调', () => {
    render(
      <TranscriptPane
        transcript={{ rows: [], lastSeq: 0, seen: new Set() }}
        session={undefined}
        collaboration={collaboration}
        collaborationOpen
      />,
    );

    const separator = screen.getByRole('separator', { name: '调整 Agent 面板宽度' });
    expect(separator.getAttribute('aria-valuenow')).toBe('384');

    dispatchPointer(separator, 'pointerdown', 1000);
    dispatchPointer(separator, 'pointermove', 900);
    expect(separator.getAttribute('aria-valuenow')).toBe('484');

    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(separator.getAttribute('aria-valuenow')).toBe('460');
  });
});

function dispatchPointer(target: Element, type: string, clientX: number): void {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    clientX: { value: clientX },
  });
  fireEvent(target, event);
}
