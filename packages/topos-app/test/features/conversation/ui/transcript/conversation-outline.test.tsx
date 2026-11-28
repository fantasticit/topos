import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ConversationHeaderProvider,
  useConversationHeader,
} from '@/features/conversation/ui/conversation-header-context.js';
import { ConversationOutline } from '@/features/conversation/ui/transcript/ConversationOutline.js';
import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from '@/features/conversation/ui/transcript/conversation-outline.module.css';

afterEach(cleanup);
function HeaderTargets() {
  const header = useConversationHeader();
  return (
    <>
      <div ref={header.attach} data-header-slot />
      <div ref={header.attachMenu} data-menu-slot />
    </>
  );
}
const blocks: TranscriptBlock[] = [
  {
    kind: 'user',
    row: {
      id: 'user-one',
      kind: 'text',
      role: 'user',
      frozen: true,
      seq: 1,
      text: '核对输入',
      at: 1700000000000,
    },
  },
  {
    kind: 'assistant',
    rows: [
      { id: 'answer', kind: 'text', role: 'assistant', frozen: true, seq: 2, text: '处理结果' },
    ],
  },
  {
    kind: 'user',
    row: {
      id: 'user-two',
      kind: 'text',
      role: 'user',
      frozen: true,
      seq: 3,
      text: '继续核对'.repeat(40),
    },
  },
];
function setup(items: TranscriptBlock[] = blocks) {
  const navigate = vi.fn();
  const view = render(
    <ConversationHeaderProvider compact>
      <HeaderTargets />
      <ConversationOutline blocks={items} activeId="user-two" onNavigate={navigate} />
    </ConversationHeaderProvider>,
  );
  return { ...view, navigate, trigger: screen.getByRole('button', { name: '对话目录' }) };
}
it('目录仅挂到更多操作区，按用户消息定位并归还焦点', () => {
  const view = setup();
  expect(view.container.querySelector('[data-menu-slot]')?.contains(view.trigger)).toBe(true);
  expect(view.container.querySelector('[data-header-slot]')?.childElementCount).toBe(0);
  expect(view.trigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(view.trigger);
  const panel = screen.getByRole('group', { name: '消息定位' });
  expect(view.trigger.getAttribute('aria-controls')).toBe(panel.id);
  expect(panel.classList.contains(styles.compactList!)).toBe(true);
  const items = within(panel).getAllByRole('button');
  expect(items).toHaveLength(2);
  expect(items.every((item) => item.classList.contains(styles.compactItem!))).toBe(true);
  expect(panel.querySelectorAll('time')).toHaveLength(1);
  expect(panel.querySelector('time')?.dateTime).toBe(new Date(1700000000000).toISOString());
  expect(document.activeElement).toBe(items[1]);
  fireEvent.click(items[1]!);
  expect(view.navigate).toHaveBeenCalledOnce();
  expect(view.navigate).toHaveBeenCalledWith('user-two');
  expect(screen.queryByRole('group', { name: '消息定位' })).toBeNull();
  expect(document.activeElement).toBe(view.trigger);
});
it('仅有助手消息时没有可定位项，空面板可用 Escape 关闭', () => {
  const view = setup([blocks[1]!]);
  fireEvent.click(view.trigger);
  const panel = screen.getByRole('group', { name: '消息定位' });
  expect(within(panel).queryAllByRole('button')).toHaveLength(0);
  expect(panel.querySelector('p')).not.toBeNull();
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(view.trigger.getAttribute('aria-expanded')).toBe('false');
  expect(view.navigate).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(view.trigger);
});
