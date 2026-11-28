import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ConversationToolMenu,
  type ConversationAppAction,
} from '@/app/composition/ConversationToolMenu.js';

afterEach(cleanup);
it('应用按公开分组呈现，开发入口不混入应用面板，选择后执行并收起', async () => {
  const actions: ConversationAppAction[] = ['related', 'related', 'other', 'more'].map(
    (group, index) => ({
      id: `action-${index}`,
      title: `操作${index}`,
      icon: 'grid',
      description: '夹具用途说明',
      statusReason: index === 2 ? '夹具状态原因' : undefined,
      conversationMenu: group as ConversationAppAction['conversationMenu'],
      onToggle: vi.fn(),
    }),
  );
  render(<ConversationToolMenu actions={actions} />);
  actions.forEach((action) => expect(action.onToggle).not.toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: '对话应用' }));
  const first = await screen.findByRole('button', { name: /^操作0/u });
  const panel = document.querySelector('[data-conversation-apps]')!;
  const groups = [...panel.querySelectorAll('section')];
  expect(groups.map((group) => within(group).getAllByRole('button').length)).toEqual([2, 1]);
  expect(within(panel as HTMLElement).getAllByRole('status')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /^操作3/u })).toBeNull();
  expect(first.querySelector('svg')).not.toBeNull();
  expect(first.querySelector('strong')).not.toBeNull();
  expect(first.querySelector('small')).not.toBeNull();
  fireEvent.click(first);
  expect(actions[0]!.onToggle).toHaveBeenCalledOnce();
  expect(actions[1]!.onToggle).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('button', { name: /^操作0/u })).toBeNull());
});
it('没有应用时不产生可聚焦入口', () => {
  render(<ConversationToolMenu actions={[]} />);
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

it('单个公开操作直接执行，不需要先展开应用网格', () => {
  const onToggle = vi.fn();
  render(
    <ConversationToolMenu actions={[{ id: 'one', title: '单项操作', icon: 'pulse', onToggle }]} />,
  );
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]!);
  expect(onToggle).toHaveBeenCalledOnce();
  expect(document.querySelector('[data-conversation-apps]')).toBeNull();
});
