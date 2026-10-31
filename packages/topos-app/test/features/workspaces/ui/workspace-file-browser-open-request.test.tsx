/**
 * 正文里的文件链接把「打开某个路径」交给右栏的「工作区文件」（design.md D4、D6，UX-02 / UX-03）：
 * 走与点目录行完全相同的 `loadPreview`，目录逐级展开到该文件并选中；文件不存在时给三段式提示，
 * 不把宿主原文与本机路径透出来。
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WorkspaceFileBrowser from '@/features/workspaces/ui/WorkspaceFileBrowser.js';
import type { WorkspaceBrowserPort } from '@/features/workspaces/model/index.js';
import { RpcError } from '@/platform/host/rpc-client.js';

afterEach(cleanup);

function treeBrowser(read?: WorkspaceBrowserPort['read']) {
  return {
    list: vi.fn(async (_workspaceId: string, path: string) => ({
      entries:
        path === ''
          ? [{ kind: 'directory' as const, name: 'out', path: 'out' }]
          : [
              { kind: 'file' as const, name: 'a.png', path: 'out/a.png' },
              { kind: 'file' as const, name: 'b.png', path: 'out/b.png' },
            ],
      nextOffset: null,
    })),
    read: vi.fn(
      read ??
        (async (_workspaceId: string, path: string) => ({
          name: path,
          mediaType: 'text/plain',
          bytes: '',
          revision: path,
        })),
    ),
    revision: vi.fn(async () => null),
  } satisfies WorkspaceBrowserPort;
}

describe('工作区文件：按请求打开某个路径', () => {
  it('读取请求的文件，目录逐级展开到它并选中，状态栏显示路径', async () => {
    const browser = treeBrowser();
    render(
      <WorkspaceFileBrowser
        browser={browser}
        workspaceId="w1"
        onClose={vi.fn()}
        embedded
        request={{ path: 'out/b.png', seq: 1 }}
      />,
    );
    await waitFor(() =>
      expect(browser.read).toHaveBeenCalledWith('w1', 'out/b.png', expect.anything()),
    );
    const row = await screen.findByRole('treeitem', { name: 'b.png' });
    expect(row.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('treeitem', { name: 'out' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(screen.getByRole('contentinfo').textContent).toContain('out/b.png');
  });

  it('同一路径再请求一次（序号变了）会重新打开', async () => {
    const browser = treeBrowser();
    const view = render(
      <WorkspaceFileBrowser
        browser={browser}
        workspaceId="w1"
        onClose={vi.fn()}
        embedded
        request={{ path: 'out/a.png', seq: 1 }}
      />,
    );
    await waitFor(() => expect(browser.read).toHaveBeenCalledTimes(1));
    view.rerender(
      <WorkspaceFileBrowser
        browser={browser}
        workspaceId="w1"
        onClose={vi.fn()}
        embedded
        request={{ path: 'out/a.png', seq: 2 }}
      />,
    );
    await waitFor(() => expect(browser.read).toHaveBeenCalledTimes(2));
  });

  it('文件不存在：三段式提示带请求的路径，不含宿主原文与本机路径，可重试', async () => {
    const browser = treeBrowser(async () => {
      throw new RpcError(-32000, "ENOENT: no such file or directory, lstat '/Users/secret/ws/x'", {
        code: 'WORKSPACE_BROWSER_NOT_FOUND',
      });
    });
    render(
      <WorkspaceFileBrowser
        browser={browser}
        workspaceId="w1"
        onClose={vi.fn()}
        embedded
        request={{ path: 'out/分镜-03.png', seq: 1 }}
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('out/分镜-03.png');
    expect(document.body.textContent).not.toContain('/Users/secret');
    expect(document.body.textContent).not.toContain('ENOENT');
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: '重试' }));
    });
    expect(browser.read).toHaveBeenCalledTimes(2);
  });
});
