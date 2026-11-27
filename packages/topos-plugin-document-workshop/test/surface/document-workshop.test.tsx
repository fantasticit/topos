// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DocumentWorkshop } from '@/surface/document-workshop.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('保存副本先保存实际草稿，再使用返回的修订发布', async () => {
  const callControl = vi.fn(async (method: string, p?: Record<string, unknown>) => {
    if (method === 'document-draft.list') {
      return [];
    }
    return {
      revision: 4,
      value: {
        workspaceId: 'workspace',
        name: 'note.md',
        format: 'markdown',
        body: p?.body ?? '正文',
      },
    };
  });
  render(
    <DocumentWorkshop
      client={{ callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="task"
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: '文档文件名称' }), {
    target: { value: 'note.md' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: '文档正文' }), {
    target: { value: '正文' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存副本' }));
  await waitFor(() =>
    expect(callControl.mock.calls.filter(([m]) => m === 'document-draft.publish')).toHaveLength(1),
  );
  const saved = callControl.mock.calls.find(([m]) => m === 'document-draft.save')![1]!;
  expect(callControl).toHaveBeenCalledWith('document-draft.publish', {
    workspaceId: 'workspace',
    id: saved.id,
    expectedRevision: 4,
    requestId: expect.any(String),
  });
});
