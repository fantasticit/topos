import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ConversationSwitchFixture } from '@/../test/conversation-switch.fixture.js';
afterEach(cleanup);
it('目标加载期间保留旧转录，加载完成后一次替换', () => {
  const { container } = render(<ConversationSwitchFixture />);
  const before = container.querySelector('[data-view="transcript"]')!.textContent;
  fireEvent.click(container.querySelector('[data-switch-request]')!);
  expect(container.querySelector('[data-view="transcript"]')!.textContent).toBe(before);
  fireEvent.click(container.querySelector('[data-switch-release]')!);
  expect(container.querySelector('[data-view="transcript"]')!.textContent).not.toBe(before);
});
it('切换会话时头部与输入框节点保持身份', () => {
  const { container } = render(<ConversationSwitchFixture />);
  const header = container.querySelector('[data-workbar]');
  const editor = container.querySelector('[contenteditable="true"]');
  expect(editor).not.toBeNull();
  fireEvent.click(container.querySelector('[data-switch-request]')!);
  fireEvent.click(container.querySelector('[data-switch-release]')!);
  expect(container.querySelector('[data-workbar]')).toBe(header);
  expect(container.querySelector('[contenteditable="true"]')).toBe(editor);
});

it('真实输入坞不重挂时恢复各会话草稿并保留编辑器节点', async () => {
  const { default: userEvent } = await import('@testing-library/user-event');
  const user = userEvent.setup();
  const { container } = render(<ConversationSwitchFixture />);
  const editor = container.querySelector<HTMLElement>('[contenteditable="true"]')!;
  await user.type(editor, 'draft-a');
  const toggle = () => {
    fireEvent.click(container.querySelector('[data-switch-request]')!);
    fireEvent.click(container.querySelector('[data-switch-release]')!);
  };
  toggle();
  expect(editor.textContent).toBe('');
  await user.type(editor, 'draft-b');
  toggle();
  expect(editor.textContent).toBe('draft-a');
  expect(container.querySelector('[contenteditable="true"]')).toBe(editor);
});
