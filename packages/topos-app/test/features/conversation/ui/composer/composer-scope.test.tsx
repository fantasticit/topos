import { render, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ComposerDock,
  type ComposerDockProps,
} from '@/features/conversation/ui/composer/ComposerDock.js';

afterEach(cleanup);

function props(workspaceId: string, currentSessionId: string | null): ComposerDockProps {
  return {
    state: {
      workspaceId,
      currentSessionId,
      sandboxMode: 'read-only',
      pendingPrompt: '',
      composerSendShortcut: 'enter',
      appShortcuts: { stopGeneration: 'Escape' },
    },
    thinking: { value: undefined, onChange: vi.fn() },
    dispatch: vi.fn(),
    placement: 'transcript',
    workspaces: [],
    library: [],
    models: [],
    currentModelId: null,
    current: undefined,
    lastError: '',
    onSend: vi.fn(),
    onStop: vi.fn(),
    onAnswer: vi.fn(),
    onSelectModel: vi.fn(),
    onSelectWorkspace: vi.fn(),
    onCreateWorkspace: vi.fn(),
  };
}

it('初始化补齐工作区保留草稿与焦点，真正切换工作区或会话时清除旧草稿', async () => {
  const user = userEvent.setup();
  const view = render(<ComposerDock {...props('', null)} />);
  await waitFor(() => expect(document.querySelector('[data-composer-input]')).not.toBeNull());
  const input = document.querySelector('[data-composer-input]')!;
  await user.click(input);
  await user.keyboard('initial draft');
  view.rerender(<ComposerDock {...props('workspace-a', null)} />);
  expect(document.querySelector('[data-composer-input]')).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.textContent).toBe('initial draft');
  view.rerender(<ComposerDock {...props('workspace-b', null)} />);
  await waitFor(() =>
    expect(document.querySelector('[data-composer-input]')?.textContent).toBe(''),
  );
  await user.click(document.querySelector('[data-composer-input]')!);
  await user.keyboard('second draft');
  view.rerender(<ComposerDock {...props('workspace-b', 'session-b')} />);
  await waitFor(() =>
    expect(document.querySelector('[data-composer-input]')?.textContent).toBe(''),
  );
});

it('会话展示物化待恢复时输入区不允许越过 pending 提交', async () => {
  const user = userEvent.setup();
  render(<ComposerDock {...props('workspace-a', 'session-a')} materializationPending />);
  await waitFor(() => expect(document.querySelector('[data-composer-input]')).not.toBeNull());
  await user.click(document.querySelector('[data-composer-input]')!);
  await user.keyboard('继续执行');

  expect(document.querySelector<HTMLButtonElement>('[data-composer-send="send"]')?.disabled).toBe(
    true,
  );
});
