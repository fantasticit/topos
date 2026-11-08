import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WorkspaceFileBrowser from '@/features/workspaces/ui/WorkspaceFileBrowser.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { WorkspaceBrowserPort } from '@/features/workspaces/model/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('工作区文件浏览器', () => {
  it('改选文件时取消前一份仍在读取的预览', async () => {
    const browser = {
      list: vi.fn(async () => ({
        entries: [
          { kind: 'file' as const, name: 'first.txt', path: 'first.txt' },
          { kind: 'file' as const, name: 'second.txt', path: 'second.txt' },
        ],
        nextOffset: null,
      })),
      read: vi.fn(async (_workspaceId: string, path: string, _signal?: AbortSignal) => ({
        name: path,
        mediaType: 'text/plain',
        bytes: '',
        revision: path,
      })),
      revision: vi.fn(async () => null),
    } satisfies WorkspaceBrowserPort;
    render(<WorkspaceFileBrowser browser={browser} workspaceId="w1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('treeitem', { name: 'first.txt' }));
    await waitFor(() => expect(browser.read).toHaveBeenCalledOnce());
    const firstSignal = browser.read.mock.calls[0]?.[2] as AbortSignal | undefined;
    fireEvent.click(screen.getByRole('treeitem', { name: 'second.txt' }));
    expect(firstSignal?.aborted).toBe(true);
  });

  it('切换、关闭和卸载预览时撤销旧媒体地址', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const release = vi.fn(async () => undefined);
    const browser = {
      list: vi.fn(async () => ({
        entries: [
          { kind: 'file' as const, name: 'first.mp3', path: 'first.mp3' },
          { kind: 'file' as const, name: 'second.mp3', path: 'second.mp3' },
        ],
        nextOffset: null,
      })),
      read: vi.fn(async (_workspaceId: string, file: string) => ({
        name: file,
        mediaType: 'audio/mpeg',
        bytes: '',
        mediaPreviewToken: file,
        mediaPreviewUrl: `http://127.0.0.1:4321/media-preview/${file}`,
        revision: '1',
      })),
      revision: vi.fn(async () => '1'),
      release,
    } satisfies WorkspaceBrowserPort;
    const view = render(
      <WorkspaceFileBrowser browser={browser} workspaceId="w1" onClose={vi.fn()} />,
    );
    fireEvent.click(await screen.findByRole('treeitem', { name: 'first.mp3' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="first.mp3"]')).not.toBeNull(),
    );
    fireEvent.click(screen.getByRole('treeitem', { name: 'second.mp3' }));
    await waitFor(() => expect(release).toHaveBeenCalledWith('first.mp3'));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-close-preview]')!);
    await waitFor(() => expect(release).toHaveBeenCalledWith('second.mp3'));
    fireEvent.click(screen.getByRole('treeitem', { name: 'first.mp3' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="first.mp3"]')).not.toBeNull(),
    );
    view.unmount();
    await waitFor(() => expect(release).toHaveBeenCalledTimes(3));
  });

  it('旧文件读取晚到时立即撤销未展示的媒体地址', async () => {
    let complete!: (value: {
      name: string;
      mediaType: string;
      bytes: string;
      mediaPreviewToken: string;
      revision: string;
    }) => void;
    const pending = new Promise<Parameters<typeof complete>[0]>((resolve) => {
      complete = resolve;
    });
    const release = vi.fn(async () => undefined);
    const browser = {
      list: vi.fn(async () => ({
        entries: [
          { kind: 'file' as const, name: 'slow.mp3', path: 'slow.mp3' },
          { kind: 'file' as const, name: 'fast.txt', path: 'fast.txt' },
        ],
        nextOffset: null,
      })),
      read: vi.fn(async (_workspaceId: string, file: string) =>
        file === 'slow.mp3'
          ? pending
          : { name: file, mediaType: 'text/plain', bytes: btoa('ready'), revision: '1' },
      ),
      revision: vi.fn(async () => '1'),
      release,
    } satisfies WorkspaceBrowserPort;
    render(<WorkspaceFileBrowser browser={browser} workspaceId="w1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('treeitem', { name: 'slow.mp3' }));
    fireEvent.click(screen.getByRole('treeitem', { name: 'fast.txt' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="fast.txt"]')).not.toBeNull(),
    );
    complete({
      name: 'slow.mp3',
      mediaType: 'audio/mpeg',
      bytes: '',
      mediaPreviewToken: 'stale',
      revision: '1',
    });
    await waitFor(() => expect(release).toHaveBeenCalledWith('stale'));
  });
  it('提供目录筛选、刷新和打开文件夹操作', async () => {
    const list = vi.fn(async () => ({
      entries: [
        { kind: 'file' as const, name: 'alpha.md', path: 'alpha.md' },
        { kind: 'file' as const, name: 'beta.md', path: 'beta.md' },
      ],
      nextOffset: null,
    }));
    const browser = {
      list,
      read: vi.fn(),
      revision: vi.fn(),
    } as unknown as WorkspaceBrowserPort;
    const onRevealWorkspace = vi.fn();

    render(
      <WorkspaceFileBrowser
        browser={browser}
        workspaceId="w1"
        onClose={vi.fn()}
        onRevealWorkspace={onRevealWorkspace}
      />,
    );
    expect(await screen.findByRole('treeitem', { name: /alpha\.md/ })).not.toBeNull();

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选工作区文件' }), {
      target: { value: 'beta' },
    });
    expect(screen.queryByRole('treeitem', { name: /alpha\.md/ })).toBeNull();
    expect(screen.getByRole('treeitem', { name: /beta\.md/ })).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
    expect(onRevealWorkspace).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '刷新目录' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('选择文件后只在预览内容区显示一次当前文件标题', async () => {
    const browser = {
      list: vi.fn(async () => ({
        entries: [{ kind: 'file' as const, name: 'report.json', path: 'drafts/report.json' }],
        nextOffset: null,
      })),
      read: vi.fn(async () => ({
        name: 'report.json',
        mediaType: 'application/json',
        bytes: Buffer.from('{}').toString('base64'),
        revision: 'r1',
      })),
      revision: vi.fn(async () => 'r1'),
    } satisfies WorkspaceBrowserPort;

    render(<WorkspaceFileBrowser browser={browser} workspaceId="w1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('treeitem', { name: 'report.json' }));
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    const preview = screen.getByRole('region', { name: '文件预览' });
    expect(within(preview).queryByRole('tab')).toBeNull();
    expect(within(preview).getAllByText('report.json')).toHaveLength(1);
  });

  it('文件版本变化后自动更新右侧内容，检查未变化时不重复读取', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let revision = 'first';
    let content = Buffer.from('first').toString('base64');
    const call = vi.fn(async (method: string) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [{ name: 'note.txt', path: 'note.txt', kind: 'file' }],
          nextOffset: null,
        };
      }
      if (method === 'workspace.browser.revision') {
        return revision;
      }
      return { name: 'note.txt', mediaType: 'text/plain', bytes: content, revision };
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    const tree = screen.getByRole('region', { name: '工作区目录' });
    fireEvent.click(await within(tree).findByRole('treeitem', { name: 'note.txt' }));
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    const download = () =>
      document.querySelector<HTMLAnchorElement>('a[download]')?.getAttribute('href');
    const original = download();

    await act(async () => vi.advanceTimersByTimeAsync(1_500));
    expect(call.mock.calls.filter(([method]) => method === 'workspace.browser.read')).toHaveLength(
      1,
    );
    revision = 'second';
    content = Buffer.from('later').toString('base64');
    await act(async () => vi.advanceTimersByTimeAsync(1_500));
    expect(download()).not.toBe(original);
    expect(download()).toContain(content);
    expect(within(tree).getByRole('treeitem', { name: 'note.txt' })).not.toBeNull();
  });

  it('文件暂时消失时不保留旧预览，文件恢复后自动重新读取', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let available = true;
    let revision = 'first';
    const call = vi.fn(async (method: string) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [{ name: 'note.txt', path: 'note.txt', kind: 'file' }],
          nextOffset: null,
        };
      }
      if (!available) {
        throw new Error('文件暂不可用');
      }
      if (method === 'workspace.browser.revision') {
        return revision;
      }
      return {
        name: 'note.txt',
        mediaType: 'text/plain',
        bytes: Buffer.from(revision).toString('base64'),
        revision,
      };
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('treeitem', { name: 'note.txt' }));
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());

    available = false;
    await act(async () => vi.advanceTimersByTimeAsync(1_500));
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
    expect(screen.getByRole('alert')).not.toBeNull();

    available = true;
    revision = 'second';
    await act(async () => vi.advanceTimersByTimeAsync(1_500));
    expect(document.querySelector('[data-preview-overlay]')).not.toBeNull();
    expect(
      document.querySelector<HTMLAnchorElement>('a[download]')?.getAttribute('href'),
    ).toContain(Buffer.from('second').toString('base64'));
  });

  it('窗口隐藏时暂停版本检查，重新显示后立即刷新文件', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let visibility: DocumentVisibilityState = 'visible';
    const original = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    let revision = 'first';
    const call = vi.fn(async (method: string) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [{ name: 'note.txt', path: 'note.txt', kind: 'file' }],
          nextOffset: null,
        };
      }
      if (method === 'workspace.browser.revision') {
        return revision;
      }
      return {
        name: 'note.txt',
        mediaType: 'text/plain',
        bytes: Buffer.from(revision).toString('base64'),
        revision,
      };
    });
    try {
      render(
        <WorkspaceFileBrowser
          browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
          workspaceId="w1"
          onClose={vi.fn()}
        />,
      );
      fireEvent.click(await screen.findByRole('treeitem', { name: 'note.txt' }));
      await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());

      visibility = 'hidden';
      revision = 'second';
      await act(async () => vi.advanceTimersByTimeAsync(4_500));
      expect(
        call.mock.calls.filter(([method]) => method === 'workspace.browser.revision'),
      ).toHaveLength(0);

      visibility = 'visible';
      await act(async () => document.dispatchEvent(new Event('visibilitychange')));
      expect(
        document.querySelector<HTMLAnchorElement>('a[download]')?.getAttribute('href'),
      ).toContain(Buffer.from('second').toString('base64'));
    } finally {
      if (original) {
        Object.defineProperty(document, 'visibilityState', original);
      } else {
        Reflect.deleteProperty(document, 'visibilityState');
      }
    }
  });

  it('旧版后台服务不支持版本接口时仍能手动预览', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const call = vi.fn(async (method: string) => {
      if (method === 'workspace.browser.list') {
        return {
          entries: [{ name: 'note.txt', path: 'note.txt', kind: 'file' }],
          nextOffset: null,
        };
      }
      if (method === 'workspace.browser.revision') {
        throw new RpcError(-32601, 'Method not found');
      }
      return {
        name: 'note.txt',
        mediaType: 'text/plain',
        bytes: Buffer.from('first').toString('base64'),
      };
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('treeitem', { name: 'note.txt' }));
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    await act(async () => vi.advanceTimersByTimeAsync(4_500));
    expect(document.querySelector('[data-preview-overlay]')).not.toBeNull();
    expect(
      call.mock.calls.filter(([method]) => method === 'workspace.browser.revision'),
    ).toHaveLength(1);
  });

  it('刷新中的旧文件应答不会覆盖新文件，关闭预览后停止检查', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let firstRevision = 'first';
    let resolveOld: ((value: unknown) => void) | undefined;
    let firstReads = 0;
    const call = vi.fn((method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.browser.list') {
        return Promise.resolve({
          entries: [
            { name: 'first.txt', path: 'first.txt', kind: 'file' },
            { name: 'second.txt', path: 'second.txt', kind: 'file' },
          ],
          nextOffset: null,
        });
      }
      if (method === 'workspace.browser.revision') {
        return Promise.resolve(params?.path === 'first.txt' ? firstRevision : 'second');
      }
      if (params?.path === 'first.txt') {
        firstReads += 1;
        if (firstReads === 2) {
          return new Promise((resolve) => {
            resolveOld = resolve;
          });
        }
      }
      const content = params?.path === 'first.txt' ? 'first' : 'second';
      return Promise.resolve({
        name: params?.path,
        mediaType: 'text/plain',
        bytes: Buffer.from(content).toString('base64'),
        revision: content,
      });
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('treeitem', { name: 'first.txt' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="first.txt"]')).not.toBeNull(),
    );
    firstRevision = 'updated';
    await act(async () => vi.advanceTimersByTimeAsync(1_500));
    expect(document.querySelector('[data-preview-id="first.txt"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('treeitem', { name: 'second.txt' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="second.txt"]')).not.toBeNull(),
    );
    await act(async () => {
      resolveOld?.({
        name: 'first.txt',
        mediaType: 'text/plain',
        bytes: Buffer.from('updated').toString('base64'),
        revision: 'updated',
      });
    });
    expect(document.querySelector('[data-preview-id="second.txt"]')).not.toBeNull();

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-close-preview]')!);
    const checks = call.mock.calls.filter(
      ([method]) => method === 'workspace.browser.revision',
    ).length;
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(
      call.mock.calls.filter(([method]) => method === 'workspace.browser.revision'),
    ).toHaveLength(checks);
  });

  it('旧文件的版本查询迟到时不读取旧内容或取消新文件预览', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let resolveRevision: ((value: string) => void) | undefined;
    const call = vi.fn((method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.browser.list') {
        return Promise.resolve({
          entries: [
            { name: 'first.txt', path: 'first.txt', kind: 'file' },
            { name: 'second.txt', path: 'second.txt', kind: 'file' },
          ],
          nextOffset: null,
        });
      }
      if (method === 'workspace.browser.revision') {
        return new Promise<string>((resolve) => {
          resolveRevision = resolve;
        });
      }
      const name = String(params?.path);
      return Promise.resolve({
        name,
        mediaType: 'text/plain',
        bytes: Buffer.from(name).toString('base64'),
        revision: name,
      });
    });
    render(
      <WorkspaceFileBrowser
        browser={createWorkspaceBrowserPort({ call } as unknown as HostBridge)}
        workspaceId="w1"
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('treeitem', { name: 'first.txt' }));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="first.txt"]')).not.toBeNull(),
    );
    await act(async () => vi.advanceTimersByTimeAsync(1_500));

    fireEvent.click(screen.getByRole('treeitem', { name: 'second.txt' }));
    await act(async () => resolveRevision?.('changed'));
    await waitFor(() =>
      expect(document.querySelector('[data-preview-id="second.txt"]')).not.toBeNull(),
    );
    expect(
      call.mock.calls.filter(
        ([method, params]) => method === 'workspace.browser.read' && params?.path === 'first.txt',
      ),
    ).toHaveLength(1);
  });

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
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-close-preview]')!);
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
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-close-preview]')!);
    expect(screen.getByRole('region', { name: '工作区文件' })).not.toBeNull();
    expect(tree.hidden).toBe(false);
    expect(document.activeElement).toBe(folder);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
