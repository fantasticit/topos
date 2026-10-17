import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { LibrarySurfaceApp } from '@/surface/library-surface.js';

vi.mock('@/surface/library/ui/AppLibrary.js', () => ({
  LibraryPane: (props: {
    onSaveCloud: (id: string, workspaceId: string, name: string) => Promise<void>;
  }) => (
    <button onClick={() => void props.onSaveCloud('artifact-1', 'workspace-1', '成果.md')}>
      回存产物
    </button>
  ),
}));

vi.mock('@/surface/library/cloud/CloudLibrary.js', () => ({
  CloudLibrary: (props: { onLogin: () => void; onBack: () => void; refreshKey: number }) => (
    <>
      <button onClick={props.onLogin}>完成登录</button>
      <button onClick={props.onBack}>返回我的文件</button>
      <output aria-label="资料刷新次数">{props.refreshKey}</output>
    </>
  ),
}));

afterEach(cleanup);

it('未登录时从本地产物进入云端资料，登录后继续上传原件', async () => {
  const calls: Array<{ method: string; params: Readonly<Record<string, unknown>> | undefined }> =
    [];
  let connected = false;
  const client = {
    async call(method: string) {
      return method === 'workspace.list'
        ? { currentWorkspaceId: 'workspace-1', workspaces: [] }
        : { conversations: [] };
    },
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      calls.push({ method, params });
      if (method === 'library.search-all') {
        return { items: [] };
      }
      if (method === 'collab.status') {
        return { connected };
      }
      if (method === 'collab.files.from-artifact') {
        return { id: 'cloud-1', version: 1 };
      }
      return {};
    },
  };
  render(<LibrarySurfaceApp client={client} scheme="light" />);
  fireEvent.click(screen.getByRole('button', { name: '回存产物' }));
  await screen.findByRole('button', { name: '完成登录' });
  connected = true;
  fireEvent.click(screen.getByRole('button', { name: '完成登录' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'collab.files.from-artifact',
      params: { id: 'artifact-1', workspaceId: 'workspace-1', onConflict: 'error' },
    }),
  );
  await waitFor(() => expect(screen.getByLabelText('资料刷新次数').textContent).toBe('1'));
});

it('状态请求迟到时不会重新打开已取消的回存流程', async () => {
  let resolveStatus: ((value: { connected: boolean }) => void) | undefined;
  const calls: string[] = [];
  const client = {
    async call() {
      return { currentWorkspaceId: 'workspace-1', workspaces: [], conversations: [] };
    },
    async callControl(method: string) {
      calls.push(method);
      if (method === 'library.search-all') {
        return { items: [] };
      }
      if (method === 'collab.status') {
        return new Promise<{ connected: boolean }>((resolve) => {
          resolveStatus = resolve;
        });
      }
      return {};
    },
  };
  render(<LibrarySurfaceApp client={client} scheme="light" />);
  fireEvent.click(screen.getByRole('button', { name: '回存产物' }));
  await waitFor(() => expect(resolveStatus).toBeDefined());
  fireEvent.click(screen.getByRole('tab', { name: '云端资料' }));
  fireEvent.click(screen.getByRole('button', { name: '返回我的文件' }));
  await act(async () => resolveStatus?.({ connected: false }));
  expect(screen.queryByRole('button', { name: '完成登录' })).toBeNull();
  expect(calls).not.toContain('collab.files.from-artifact');
});

it('上传已发出后离开云端资料不会被迟到的成功结果强制切回', async () => {
  let connected = false;
  let resolveUpload: ((value: { id: string; version: number }) => void) | undefined;
  const client = {
    async call() {
      return { currentWorkspaceId: 'workspace-1', workspaces: [], conversations: [] };
    },
    async callControl(method: string) {
      if (method === 'library.search-all') {
        return { items: [] };
      }
      if (method === 'collab.status') {
        return { connected };
      }
      if (method === 'collab.files.from-artifact') {
        return new Promise<{ id: string; version: number }>((resolve) => {
          resolveUpload = resolve;
        });
      }
      return {};
    },
  };
  render(<LibrarySurfaceApp client={client} scheme="light" />);
  fireEvent.click(screen.getByRole('button', { name: '回存产物' }));
  await screen.findByRole('button', { name: '完成登录' });
  connected = true;
  fireEvent.click(screen.getByRole('button', { name: '完成登录' }));
  await waitFor(() => expect(resolveUpload).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: '返回我的文件' }));
  await act(async () => resolveUpload?.({ id: 'cloud-1', version: 1 }));
  expect(screen.queryByRole('button', { name: '完成登录' })).toBeNull();
});

it('同名回存上传途中取消后不会被迟到的成功结果切页', async () => {
  let resolveUpload: ((value: { id: string; version: number }) => void) | undefined;
  let uploadCount = 0;
  const client = {
    async call() {
      return { currentWorkspaceId: 'workspace-1', workspaces: [], conversations: [] };
    },
    async callControl(method: string) {
      if (method === 'library.search-all') {
        return { items: [] };
      }
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.from-artifact') {
        uploadCount += 1;
        if (uploadCount === 1) {
          throw new Error('已有同名文件。');
        }
        return new Promise<{ id: string; version: number }>((resolve) => {
          resolveUpload = resolve;
        });
      }
      return {};
    },
  };
  render(<LibrarySurfaceApp client={client} scheme="light" />);
  fireEvent.click(screen.getByRole('button', { name: '回存产物' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '继续上传' }));
  await waitFor(() => expect(resolveUpload).toBeDefined());
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await act(async () => resolveUpload?.({ id: 'cloud-1', version: 1 }));
  expect(screen.queryByRole('button', { name: '完成登录' })).toBeNull();
  expect(screen.getByRole('button', { name: '回存产物' })).toBeTruthy();
});

it.each(['返回我的文件', '本地文件'])(
  '通过%s离开登录页后再次登录不会上传已放弃的产物',
  async (exitAction) => {
    const calls: string[] = [];
    let connected = false;
    const client = {
      async call() {
        return { currentWorkspaceId: 'workspace-1', workspaces: [], conversations: [] };
      },
      async callControl(method: string) {
        calls.push(method);
        if (method === 'library.search-all') {
          return { items: [] };
        }
        if (method === 'collab.status') {
          return { connected };
        }
        if (method === 'collab.files.from-artifact') {
          return { id: 'cloud-1', version: 1 };
        }
        return {};
      },
    };
    render(<LibrarySurfaceApp client={client} scheme="light" />);
    fireEvent.click(screen.getByRole('button', { name: '回存产物' }));
    await screen.findByRole('button', { name: '完成登录' });
    fireEvent.click(
      screen.getByRole(exitAction === '返回我的文件' ? 'button' : 'tab', { name: exitAction }),
    );
    fireEvent.click(screen.getByRole('tab', { name: '云端资料' }));
    connected = true;
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '完成登录' })));
    expect(calls).not.toContain('collab.files.from-artifact');
  },
);

it('本地产物同名选择失败时保留弹层供重试', async () => {
  const client = {
    async call() {
      return { currentWorkspaceId: 'workspace-1', workspaces: [], conversations: [] };
    },
    async callControl(method: string, params?: Readonly<Record<string, unknown>>) {
      if (method === 'library.search-all') {
        return { items: [] };
      }
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.files.from-artifact') {
        throw new Error(params?.onConflict === 'error' ? '已有同名文件。' : '上传失败，请重试。');
      }
      return {};
    },
  };
  render(<LibrarySurfaceApp client={client} scheme="light" />);
  fireEvent.click(screen.getByRole('button', { name: '回存产物' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '继续上传' }));
  await within(dialog).findByText('上传失败，请重试。');
  expect(screen.getByRole('dialog')).toBe(dialog);
});
