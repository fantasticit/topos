// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MailDraft } from '@/surface/mail-draft.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('保存后的修订用于下次提交，列表信封中的身份不丢失', async () => {
  const callControl = vi.fn(async (method: string, p?: Record<string, unknown>) =>
    method === 'mail-draft.list'
      ? []
      : { revision: 3, value: { workspaceId: 'workspace', to: '', subject: '', body: p?.body } },
  );
  render(
    <MailDraft
      client={{ callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="task"
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: '邮件正文' }), {
    target: { value: '第一版' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存本机草稿' }));
  await waitFor(() =>
    expect(callControl.mock.calls.filter(([m]) => m === 'mail-draft.save')).toHaveLength(1),
  );
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '邮件正文' })).toHaveProperty('disabled', false),
  );
  const first = callControl.mock.calls.find(([m]) => m === 'mail-draft.save')![1]!;
  fireEvent.change(screen.getByRole('textbox', { name: '邮件正文' }), {
    target: { value: '第二版' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存本机草稿' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenLastCalledWith('mail-draft.list', { workspaceId: 'workspace' }),
  );
  expect(callControl.mock.calls.filter(([m]) => m === 'mail-draft.save')[1]![1]).toEqual({
    ...first,
    expectedRevision: 3,
    body: '第二版',
  });
});
