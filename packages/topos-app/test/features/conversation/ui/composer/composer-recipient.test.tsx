import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
afterEach(cleanup);

it('恢复接收对象后不会被初始空草稿擦除，两次发送均保留该执行者', async () => {
  const onSend = vi.fn();
  const user = userEvent.setup();
  render(
    <AppComposer
      workspaceId="workspace"
      sandboxMode="read-only"
      placement="transcript"
      dispatch={vi.fn()}
      onSend={onSend}
      recipients={{
        initial: { id: 'codex', label: 'Codex' },
        options: [{ id: 'codex', label: 'Codex' }],
        project: 'D:/project',
        onOpen: vi.fn(),
        onConfigure: vi.fn(),
        onProjectChange: vi.fn(),
      }}
    />,
  );
  await waitFor(() => expect(document.querySelector('[data-mention-kind="agent"]')).not.toBeNull());
  await waitFor(() =>
    expect(document.activeElement?.hasAttribute('data-composer-input')).toBe(true),
  );
  await user.keyboard('first');
  await user.click(document.querySelector('[data-composer-send="send"]')!);
  await waitFor(() =>
    expect(document.activeElement?.hasAttribute('data-composer-input')).toBe(true),
  );
  await user.keyboard('second');
  await user.click(document.querySelector('[data-composer-send="send"]')!);
  expect(onSend.mock.calls.map(([input]) => input.text)).toEqual([
    expect.stringMatching(/^@agent\{codex\|Codex\}\s*first$/u),
    expect.stringMatching(/^@agent\{codex\|Codex\}\s*second$/u),
  ]);
});

it('从 @ 菜单选择执行者，保留正文并发送到指定项目，切换时只有一个接收对象', async () => {
  const user = userEvent.setup();
  const onSend = vi.fn();
  const onOpen = vi.fn();
  render(
    <AppComposer
      workspaceId="workspace"
      sandboxMode="read-only"
      placement="transcript"
      dispatch={vi.fn()}
      onSend={onSend}
      sendBlockedReason="主模型尚未配置"
      recipients={{
        options: [
          { id: 'codex', label: 'Codex' },
          { id: 'claude', label: 'Claude Code' },
          { id: '', label: 'Topos' },
        ],
        project: 'D:/Projects/sample',
        onProjectChange: vi.fn(),
        onOpen,
        onConfigure: vi.fn(),
      }}
      files={[{ id: 'uploads/readme.md', name: 'readme.md', origin: 'workspace' }]}
    />,
  );
  await waitFor(() => expect(document.querySelector('[data-composer-input]')).not.toBeNull());
  await user.click(document.querySelector('[data-composer-input]')!);
  await user.keyboard('检查参数 @');
  await user.click(await screen.findByRole('option', { name: /Codex/u }));
  await waitFor(() => expect(document.querySelector('[data-mention-kind="agent"]')).not.toBeNull());
  expect(onSend).not.toHaveBeenCalled();
  expect(onOpen).toHaveBeenCalledTimes(1);
  await user.click(document.querySelector('[data-composer-send="send"]')!);
  expect(onSend).toHaveBeenCalledWith(
    expect.objectContaining({
      text: expect.stringMatching(/^@agent\{codex\|Codex\}\s*检查参数\s*$/u),
      externalProject: 'D:/Projects/sample',
      sandboxMode: 'read-only',
    }),
  );
  await user.keyboard('继续检查 @cl');
  await user.keyboard('{Enter}');
  expect(onSend).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(
      document.querySelectorAll('[data-mention-kind="agent"][data-mention-id="claude"]'),
    ).toHaveLength(1),
  );
  await user.click(document.querySelector('[data-composer-send="send"]')!);
  expect(onSend.mock.calls[1]?.[0]).toMatchObject({
    text: expect.stringMatching(/^@agent\{claude\|Claude Code\}\s*继续检查\s*$/u),
  });
});
