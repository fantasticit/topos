// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WorkspaceDevelopment } from '@/surface/workspace-development.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('安全点恢复必须预览并确认，使用预览回执而非列表修订', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'development.records') {
      return [{ id: 'point', document: { createdAt: 1, value: { oid: 'commit' } } }];
    }
    if (method === 'savepoint.preview') {
      return { id: 'point', revision: 'reviewed', excluded: [], diff: 'diff' };
    }
    return { restored: true };
  });
  const call = vi.fn(async () => ({ conversations: [] }));
  render(
    <WorkspaceDevelopment
      client={{ callControl, call } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '预览恢复' }));
  fireEvent.click(await screen.findByRole('button', { name: '确认恢复工作文件' }));
  expect(callControl.mock.calls.filter(([method]) => method === 'savepoint.restore')).toHaveLength(
    0,
  );
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^恢\s*复$/ }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('savepoint.restore', {
      workspaceId: 'workspace',
      id: 'point',
      expectedRevision: 'reviewed',
      confirmed: true,
    }),
  );
});
