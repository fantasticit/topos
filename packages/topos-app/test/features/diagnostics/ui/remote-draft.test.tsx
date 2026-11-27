import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SystemSettingsProvider } from '@/features/diagnostics/application/system-context.js';
import {
  RemoteScopeDraftDialog,
  TaskShareDraftDialog,
} from '@/features/diagnostics/ui/ExternalDraftDialogs.js';
import type { ExternalDrafts } from '@/features/diagnostics/model/system-types.js';
import type { SystemPort } from '@/features/diagnostics/data/system-port.js';
afterEach(cleanup);
it('保留编辑起点修订，保存冲突不关闭、不清空选择', async () => {
  const request = vi.fn(async () => {
    throw new Error('修订冲突');
  });
  const saved = vi.fn(async () => undefined);
  const close = vi.fn();
  const port = { request, download: vi.fn() } as unknown as SystemPort;
  const renderAt = (revision: number) => (
    <SystemSettingsProvider
      port={port}
      sources={[{ id: 'source-a', displayName: '本机来源' }]}
      tasks={[]}
      openTask={() => undefined}
    >
      <RemoteScopeDraftDialog
        active
        data={
          {
            remote: { revision, selectedSourceKeys: [] },
            shared: { revision: 0, drafts: [] },
            invalidSourceKeys: [],
            issues: [],
          } satisfies ExternalDrafts
        }
        onClose={close}
        saved={saved}
        dirty={vi.fn()}
      />
    </SystemSettingsProvider>
  );
  const view = render(renderAt(1));
  fireEvent.click(screen.getByRole('checkbox', { name: '本机来源' }));
  view.rerender(renderAt(2));
  fireEvent.click(screen.getByRole('button', { name: '保存本机草稿' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('external.drafts.remote.save', {
      revision: 1,
      selectedSourceKeys: ['source-a'],
    }),
  );
  expect((screen.getByRole('checkbox', { name: '本机来源' }) as HTMLInputElement).checked).toBe(
    true,
  );
  expect(saved).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('任务目录重新排序不会把已编辑草稿保存给另一条任务', async () => {
  const request = vi.fn(async () => undefined);
  const port = { request, download: vi.fn() } as unknown as SystemPort;
  const draft = {
    revision: 1,
    workspaceId: 'w1',
    sessionId: 's1',
    access: 'read-only' as const,
    validityDays: 7 as const,
    includeResultRefs: [],
  };
  const data: ExternalDrafts = {
    remote: { revision: 0, selectedSourceKeys: [] },
    shared: { revision: 1, drafts: [draft] },
    invalidSourceKeys: [],
    issues: [],
  };
  const tasks = [
    { workspaceId: 'w1', sessionId: 's1', title: '任务甲' },
    { workspaceId: 'w1', sessionId: 's2', title: '任务乙' },
  ];
  const at = (reversed: boolean) => (
    <SystemSettingsProvider
      port={port}
      tasks={reversed ? [...tasks].reverse() : tasks}
      sources={[]}
      openTask={() => undefined}
    >
      <TaskShareDraftDialog
        active
        data={data}
        draft={draft}
        onClose={vi.fn()}
        saved={async () => undefined}
        dirty={vi.fn()}
      />
    </SystemSettingsProvider>
  );
  const view = render(at(false));
  view.rerender(at(true));
  fireEvent.click(screen.getByRole('button', { name: '保存本机草稿' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'external.drafts.task.save',
      expect.objectContaining({ workspaceId: 'w1', sessionId: 's1', revision: 1 }),
    ),
  );
});
