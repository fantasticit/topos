import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WorkspaceFileBrowser from '@/features/workspaces/ui/WorkspaceFileBrowser.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

describe('工作区文件浏览器', () => {
  it('预览失败后仍可返回文件树选择其他文件', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [{ name: 'large.pdf', path: 'large.pdf', kind: 'file' }],
          nextOffset: null,
        };
      }
      throw new Error('文件超过预览大小限制');
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    const file = await screen.findByRole('treeitem', { name: 'large.pdf' });
    file.focus();
    fireEvent.click(file);
    expect(await screen.findByRole('alert')).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '返回文件列表' }));
    fireEvent.click(screen.getByRole('button', { name: '返回文件列表' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(file);
    expect(
      screen.getByRole('region', { name: '工作区文件' }).getAttribute('data-has-preview'),
    ).toBe('false');
  });

  it('按需展开目录，点击文件交给同一预览面板', async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.browser.list') {
        if (params?.path === 'src') {
          return {
            entries: [{ name: 'main.md', path: 'src/main.md', kind: 'file' }],
            nextOffset: null,
          };
        }
        return { entries: [{ name: 'src', path: 'src', kind: 'directory' }], nextOffset: null };
      }
      return { name: 'main.md', mediaType: 'text/markdown', bytes: 'IyDmoIfpopg=' };
    });
    const onClose = vi.fn();
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={onClose}
      />,
    );

    const tree = screen.getByRole('region', { name: '工作区目录' });
    fireEvent.click(await within(tree).findByRole('treeitem', { name: 'src' }));
    fireEvent.click(await within(tree).findByRole('treeitem', { name: 'main.md' }));
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    expect(tree.hidden).toBe(true);
    expect(call).toHaveBeenCalledWith('workspace.browser.list', {
      workspaceId: 'w1',
      path: 'src',
      offset: 0,
    });
    expect(call).toHaveBeenCalledWith('workspace.browser.read', {
      workspaceId: 'w1',
      path: 'src/main.md',
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(screen.getByRole('region', { name: '工作区文件' })).not.toBeNull();
    expect(tree.hidden).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
