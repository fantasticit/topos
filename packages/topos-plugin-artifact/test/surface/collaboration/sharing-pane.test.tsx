import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SharingPane } from '@/surface/collaboration/CollaborationPanels.js';

afterEach(cleanup);

it('所有者可撤销待接受邀请并刷新列表', async () => {
  const pending = [{ id: 'invite-1', email: 'reader@localhost', role: 'reader' }];
  const controls: string[] = [];
  const client = {
    async callControl(method: string) {
      controls.push(method);
      if (method === 'collab.page-invitations') {
        return [...pending];
      }
      if (method === 'collab.invitation-revoke') {
        pending.length = 0;
      }
      return null;
    },
  };
  render(
    <SharingPane
      client={client}
      page={{ id: 'page-1', title: '方案', version: 1, role: 'owner', files: {} }}
      members={[]}
      onMembers={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '撤销邀请' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '撤销邀请' })).toBeNull());
  expect(controls).toEqual([
    'collab.page-invitations',
    'collab.invitation-revoke',
    'collab.page-invitations',
  ]);
});
