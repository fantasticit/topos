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

test('紧凑目录使用相同的定位入口，选中或按 Escape 后恢复触发器焦点', () => {
  const onNavigate = vi.fn();
  render(
    <ConversationOutline
      blocks={[
        {
          kind: 'user',
          row: { id: 'user-2', kind: 'text', role: 'user', text: '继续核对', seq: 2, frozen: true },
        },
      ]}
      onNavigate={onNavigate}
    />,
  );
  const trigger = document.querySelector<HTMLButtonElement>('[data-compact-outline-trigger]')!;
  fireEvent.click(trigger);
  const item = document.querySelector<HTMLButtonElement>('[data-compact-outline-item]')!;
  fireEvent.click(item);
  expect(onNavigate).toHaveBeenCalledWith('user-2');
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(trigger);
  fireEvent.keyDown(document.querySelector('[data-compact-outline-item]')!, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(onNavigate).toHaveBeenCalledTimes(1);
});
