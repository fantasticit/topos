import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ConversationOutline } from '@/features/conversation/ui/transcript/ConversationOutline.js';
import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';

afterEach(() => {
  document.body.innerHTML = '';
});

test('用户消息和助手回复分别定位到自己的轮次', () => {
  const blocks: TranscriptBlock[] = [
    {
      kind: 'user',
      row: {
        id: 'user-1',
        kind: 'text',
        role: 'user',
        text: '请整理发布事项',
        seq: 1,
        frozen: true,
      },
    },
    {
      kind: 'assistant',
      rows: [
        {
          id: 'answer-1',
          kind: 'text',
          role: 'assistant',
          text: '还有两项待确认',
          seq: 2,
          frozen: true,
        },
      ],
    },
  ];
  const userScroll = vi.fn();
  const answerScroll = vi.fn();
  render(
    <>
      <div
        data-outline-target="user-1"
        ref={(node) => {
          if (node) {
            node.scrollIntoView = userScroll;
          }
        }}
      />
      <div
        data-outline-target="answer-1"
        ref={(node) => {
          if (node) {
            node.scrollIntoView = answerScroll;
          }
        }}
      />
      <ConversationOutline blocks={blocks} />
    </>,
  );
  expect(
    screen.getByRole('navigation', { name: '对话目录' }).querySelectorAll('button'),
  ).toHaveLength(2);
  const userAnchor = screen.getByRole('button', { name: /用户消息：请整理发布事项/ });
  fireEvent.mouseEnter(userAnchor);
  expect(screen.getByRole('tooltip').textContent).toContain('请整理发布事项');
  fireEvent.click(userAnchor);
  expect(userScroll).toHaveBeenCalledWith({ block: 'center' });
  fireEvent.click(screen.getByRole('button', { name: /助手回复：还有两项待确认/ }));
  expect(answerScroll).toHaveBeenCalledWith({ block: 'center' });
  expect(
    screen.getByRole('button', { name: /助手回复：还有两项待确认/ }).getAttribute('aria-current'),
  ).toBe('location');
});
