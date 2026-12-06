import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { useWorkspaceFiles } from '@/features/workspaces/application/use-workspace-files.js';
import type { WorkspaceService } from '@/features/workspaces/model/workspaces-service.js';
import type { WorkspaceFileRow } from '@/features/workspaces/model/workspace-files.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import { matchingFiles, type ComposerFile } from '@/shared/lib/file-picker.js';

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function serviceWith(search: WorkspaceService['searchWorkspaceFiles']): WorkspaceService {
  return {
    loadWorkspaceFiles: async () => ({
      files: [{ path: 'uploads/brief.md', name: 'brief.md' }],
      truncated: false,
    }),
    searchWorkspaceFiles: search,
    browseDirectories: async () => ({ path: '', parent: null, entries: [] }) as never,
  };
}

it('@ 的候选按相关度排序：名字命中排在只有路径命中之前，同一来源分组内排序', () => {
  const files: ComposerFile[] = [
    { id: 'uploads/notes/composer-plan.md', name: 'composer-plan.md', origin: 'workspace' },
    { id: 'docs/composer/readme.md', name: 'readme.md', origin: 'workspace' },
    { id: 'src/composer.ts', name: 'composer.ts', origin: 'workspace' },
    { id: 'artifact-1', name: 'composer.png', origin: 'session' },
    { id: 'src/other.ts', name: 'other.ts', origin: 'workspace' },
  ];
  expect(matchingFiles(files, 'composer').map((file) => file.id)).toEqual([
    'src/composer.ts',
    'uploads/notes/composer-plan.md',
    'docs/composer/readme.md',
    'artifact-1',
  ]);
  // 跳字也能命中。
  expect(matchingFiles(files, 'cmpsr').map((file) => file.id)).toContain('src/composer.ts');
});

it('检索结果并进工作区候选；先发后到的旧应答不覆盖新应答', async () => {
  const slow = deferred<readonly WorkspaceFileRow[]>();
  const fast = deferred<readonly WorkspaceFileRow[]>();
  const search = vi
    .fn<WorkspaceService['searchWorkspaceFiles']>()
    .mockReturnValueOnce(slow.promise)
    .mockReturnValueOnce(fast.promise);
  const service = serviceWith(search);
  const { result } = renderHook(() => useWorkspaceFiles(service, 'w'));
  act(() => result.current!.onOpen());
  await waitFor(() => expect(result.current!.status).toBe('ready'));

  act(() => result.current!.onSearch('co'));
  await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
  act(() => result.current!.onSearch('comp'));
  await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
  expect(search.mock.calls.map(([, query]) => query)).toEqual(['co', 'comp']);

  await act(async () => fast.resolve([{ path: 'src/composer.ts', name: 'composer.ts' }]));
  await waitFor(() =>
    expect(result.current!.files.map((row) => row.path)).toEqual([
      'uploads/brief.md',
      'src/composer.ts',
    ]),
  );
  await act(async () => slow.resolve([{ path: 'src/config.ts', name: 'config.ts' }]));
  expect(result.current!.files.map((row) => row.path)).toEqual([
    'uploads/brief.md',
    'src/composer.ts',
  ]);
});

it('输入框里敲 @ 与查询时把针交给工作区检索', async () => {
  const onSearchFiles = vi.fn();
  const view = render(
    <ComposerToolbarProvider>
      <AppComposer
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={vi.fn()}
        onStop={vi.fn()}
        modelReady
        files={[{ id: 'src/composer.ts', name: 'composer.ts', origin: 'workspace' }]}
        onSearchFiles={onSearchFiles}
      />
    </ComposerToolbarProvider>,
  );
  const editor = await vi.waitFor(() => {
    const found = view.container.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
  await userEvent.setup().type(editor, '@cmp');
  expect(onSearchFiles).toHaveBeenLastCalledWith('cmp');
  await waitFor(() =>
    expect(document.querySelector('[data-file-id="src/composer.ts"]')).not.toBeNull(),
  );
});
