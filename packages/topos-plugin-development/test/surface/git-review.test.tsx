// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GitReview, changedFiles } from '@/surface/git-review.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('重命名的原路径不成为第二个文件，并保留空格', () => {
  expect(changedFiles('R  new name.ts\0old name.ts\0 M next.ts\0')).toEqual([
    { path: 'new name.ts', index: 'R', working: ' ' },
    { path: 'next.ts', index: ' ', working: 'M' },
  ]);
});
it('暂存动作携带已审阅快照和显式文件选择', async () => {
  const callControl = vi.fn(async () => ({
    revision: 'snapshot',
    status: ' M file.ts\0',
    working: 'diff',
    staged: '',
    head: 'head',
    untracked: [],
  }));
  render(
    <GitReview
      client={
        { callControl, report: vi.fn(async () => undefined) } as unknown as PluginSurfaceClient
      }
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="task"
    />,
  );
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '暂存所选文件' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('repository.stage', {
      workspaceId: 'workspace',
      expectedRevision: 'snapshot',
      paths: ['file.ts'],
      message: '',
    }),
  );
});
