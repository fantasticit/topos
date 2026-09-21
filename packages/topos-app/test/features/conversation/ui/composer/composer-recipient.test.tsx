import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
afterEach(cleanup);

it('已知不可用的候选不能被鼠标或 Enter 插入，仍可选择其他执行者', async () => {
  const user = userEvent.setup();
  const onSend = vi.fn();
  render(
    <AppComposer
      workspaceId="w"
      sandboxMode="read-only"
      placement="transcript"
      dispatch={vi.fn()}
      onSend={onSend}
      recipients={{
        options: [
          { id: 'claude', label: 'Claude Code', unavailableReason: '需更新' },
          { id: 'codex', label: 'Codex' },
        ],
        project: 'D:/project',
        onOpen: vi.fn(),
        onConfigure: vi.fn(),
        onProjectChange: vi.fn(),
      }}
    />,
  );
  const input = document.querySelector('[data-composer-input]')!;
  await user.click(input);
  await user.keyboard('@');
  const blocked = await screen.findByRole('option', { name: /Claude Code/u });
  expect(blocked).toHaveProperty('disabled', true);
  await user.keyboard('{Enter}');
  expect(document.querySelector('[data-mention-kind="agent"]')).toBeNull();
  expect(onSend).not.toHaveBeenCalled();
  await user.click(blocked);
  expect(document.querySelector('[data-mention-kind="agent"]')).toBeNull();
  await user.click(await screen.findByRole('option', { name: /Codex/u }));
  await waitFor(() =>
    expect(
      document.querySelector('[data-mention-kind="agent"]')?.getAttribute('data-mention-id'),
    ).toBe('codex'),
  );
});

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
  /*
   * **等这一次发送真的把编辑器清干净、焦点也回来了，再打下一句。**
   *
   * 发送之后编辑器要清空并重新聚焦，中间隔着一次渲染；不等的话紧接着的头几个按键落在
   * 那次渲染之前被静静吃掉，于是 `@cl` 这根针根本没建立，随后的 Enter 什么都没选中。
   * 等的是条件不是时长——加个固定 sleep 也能过，但那是把时序赌在机器快慢上。
   */
  await waitFor(() => {
    const input = document.querySelector('[data-composer-input]');
    // 收件人那枚芯片是**粘性**的，发送清掉的只有正文——所以判据是"上一句不在了"。
    expect(input?.textContent).not.toContain('检查参数');
    expect(document.activeElement).toBe(input);
  });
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
