import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { RecipientDirectory } from '@/features/conversation/ui/composer/RecipientDirectory.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

it('首次目录失效时可返回工作区并选择，不被困在重试', async () => {
  const base = port();
  const browseDirectories = vi
    .fn()
    .mockRejectedValueOnce(new Error('目录不可用'))
    .mockResolvedValue({ path: 'D:/workspace', locations: [], directories: [], truncated: false });
  render(
    <RecipientDirectory
      recipients={{ ...base, project: 'D:/missing', browseDirectories }}
      label="Codex"
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: '选择执行目录' }));
  await userEvent.click(await screen.findByRole('button', { name: '返回工作区' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '选择此目录' }).hasAttribute('disabled')).toBe(false),
  );
  await userEvent.click(screen.getByRole('button', { name: '选择此目录' }));
  expect(base.onProjectChange).toHaveBeenCalledWith('D:/workspace');
});
const port = (onProjectChange = vi.fn()) => ({
  options: [],
  project: '',
  onProjectChange,
  onOpen: vi.fn(),
  onConfigure: vi.fn(),
});
it('系统目录选择返回绝对路径，取消不回写，选择期间防止重复弹出', async () => {
  let finish!: (path: string | undefined) => void;
  window.__TOPOS_PICK_FOLDER = vi.fn(
    () =>
      new Promise<string | undefined>((resolve) => {
        finish = resolve;
      }),
  );
  const recipients = port();
  render(<RecipientDirectory recipients={recipients} label="Claude Code" />);
  await userEvent.click(screen.getByRole('button', { name: '选择执行目录' }));
  expect(window.__TOPOS_PICK_FOLDER).toHaveBeenCalledTimes(1);
  finish('D:/project');
  await waitFor(() => expect(recipients.onProjectChange).toHaveBeenCalledWith('D:/project'));
  await userEvent.click(screen.getByRole('button', { name: '选择执行目录' }));
  await act(async () => {
    finish(undefined);
  });
  expect(recipients.onProjectChange).toHaveBeenCalledTimes(1);
});

it('网页按目录列表进入并确认，取消保持原值；锁定时不能选择', async () => {
  const base = port();
  const browseDirectories = vi.fn(async (path?: string) => ({
    path: path ?? 'D:/workspace',
    parent: 'D:/',
    locations: [],
    truncated: false,
    directories: path ? [] : [{ name: 'child', path: 'D:/workspace/child' }],
  }));
  const recipients = { ...base, browseDirectories };
  const view = render(<RecipientDirectory recipients={recipients} label="Codex" />);
  await userEvent.click(screen.getByRole('button', { name: '选择执行目录' }));
  await userEvent.click(await screen.findByRole('button', { name: 'child' }));
  await waitFor(() => expect(browseDirectories).toHaveBeenCalledWith('D:/workspace/child'));
  await userEvent.click(screen.getByRole('button', { name: '选择此目录' }));
  expect(base.onProjectChange).toHaveBeenCalledWith('D:/workspace/child');
  view.rerender(
    <RecipientDirectory recipients={{ ...recipients, projectLocked: true }} label="Codex" />,
  );
  expect(screen.getByRole('button', { name: '选择执行目录' }).hasAttribute('disabled')).toBe(true);
});
it('切换会话后原生选择器晚返回，不修改新旧会话', async () => {
  let finish!: (path: string | undefined) => void;
  window.__TOPOS_PICK_FOLDER = () =>
    new Promise<string | undefined>((resolve) => {
      finish = resolve;
    });
  const first = port();
  const next = port();
  const view = render(<RecipientDirectory recipients={first} label="Codex" />);
  await userEvent.click(screen.getByRole('button', { name: '选择执行目录' }));
  view.rerender(<RecipientDirectory recipients={next} label="Codex" />);
  await act(async () => {
    finish('D:/stale');
  });
  expect(first.onProjectChange).not.toHaveBeenCalled();
  expect(next.onProjectChange).not.toHaveBeenCalled();
});
