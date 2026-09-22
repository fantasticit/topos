import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WorkspaceFileBrowser from '@/features/workspaces/ui/WorkspaceFileBrowser.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

describe('工作区文件浏览器', () => {
  it('切换文件后较早的读取结果不能覆盖右侧新预览', async () => {
    const pending = new Map<string, (value: unknown) => void>();
    const call = vi.fn((method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.browser.list') {
        return Promise.resolve({
          entries: [
            { name: 'first.md', path: 'first.md', kind: 'file' },
            { name: 'second.md', path: 'second.md', kind: 'file' },
          ],
          nextOffset: null,
        });
      }
      return new Promise((resolve) => pending.set(String(params?.path), resolve));
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    const tree = screen.getByRole('region', { name: '工作区目录' });
    fireEvent.click(await within(tree).findByRole('treeitem', { name: 'first.md' }));
    fireEvent.click(within(tree).getByRole('treeitem', { name: 'second.md' }));
    await act(async () => {
      pending.get('second.md')?.({
        name: 'second.md',
        mediaType: 'text/markdown',
        bytes: 'IyDmoIfpopg=',
      });
    });
    expect(document.querySelector('[data-preview-id="second.md"]')).not.toBeNull();
    await act(async () => {
      pending.get('first.md')?.({
        name: 'first.md',
        mediaType: 'text/markdown',
        bytes: 'IyDmoIfpopg=',
      });
    });
    expect(document.querySelector('[data-preview-id="second.md"]')).not.toBeNull();
    expect(tree.hidden).toBe(false);
  });

  it('选中另一文件时目录保持展开，右侧直接换成新文件', async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [
            { name: 'first.md', path: 'first.md', kind: 'file' },
            { name: 'second.md', path: 'second.md', kind: 'file' },
          ],
          nextOffset: null,
        };
      }
      const name = String(params?.path);
      return { name, mediaType: 'text/markdown', bytes: 'IyDmoIfpopg=' };
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    const tree = screen.getByRole('region', { name: '工作区目录' });
    fireEvent.click(await within(tree).findByRole('treeitem', { name: 'first.md' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="first.md"]')).not.toBeNull(),
    );
    fireEvent.click(within(tree).getByRole('treeitem', { name: 'second.md' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="second.md"]')).not.toBeNull(),
    );
    expect(within(tree).getByRole('treeitem', { name: 'first.md' })).not.toBeNull();
    expect(tree.hidden).toBe(false);
  });

  it('预览失败时目录树仍在左侧，可以直接选择其他文件', async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [
            { name: 'large.pdf', path: 'large.pdf', kind: 'file' },
            { name: 'next.md', path: 'next.md', kind: 'file' },
          ],
          nextOffset: null,
        };
      }
      if (params?.path === 'large.pdf') {
        throw new Error('文件超过预览大小限制');
      }
      return { name: 'next.md', mediaType: 'text/markdown', bytes: 'IyDmoIfpopg=' };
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
    const tree = screen.getByRole('region', { name: '工作区目录' });
    expect(tree.hidden).toBe(false);
    const next = within(tree).getByRole('treeitem', { name: 'next.md' });
    fireEvent.click(next);
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(tree.hidden).toBe(false);
    expect(document.activeElement).toBe(next);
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
        return {
          entries: [
            { name: 'other', path: 'other', kind: 'directory' },
            { name: 'src', path: 'src', kind: 'directory' },
          ],
          nextOffset: null,
        };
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
    expect(tree.hidden).toBe(false);
    expect(screen.getByRole('region', { name: '文件预览' })).not.toBeNull();
    expect(call).toHaveBeenCalledWith('workspace.browser.list', {
      workspaceId: 'w1',
      path: 'src',
      offset: 0,
    });
    expect(call).toHaveBeenCalledWith('workspace.browser.read', {
      workspaceId: 'w1',
      path: 'src/main.md',
    });
    const folder = within(tree).getByRole('treeitem', { name: 'src' });
    fireEvent.click(folder);
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(screen.getByRole('region', { name: '工作区文件' })).not.toBeNull();
    expect(tree.hidden).toBe(false);
    expect(document.activeElement).toBe(folder);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
