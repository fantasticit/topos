import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { LibrarySurfaceApp } from '@/surface/library-surface.js';

afterEach(cleanup);

it('用户能从我的文件进入协作页面并返回', async () => {
  const client = {
    async call(method: string) {
      return method === 'workspace.list'
        ? { currentWorkspaceId: 'w1', workspaces: [] }
        : { conversations: [] };
    },
    async callControl(method: string) {
      if (method === 'library.search-all') {
        return { items: [] };
      }
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages' || method === 'collab.invitations') {
        return [];
      }
      return {};
    },
  };
  render(<LibrarySurfaceApp client={client} scheme="light" />);
  fireEvent.click(screen.getByRole('button', { name: '协作页面' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: '协作页面' })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '返回我的文件' }));
  expect(document.querySelector('[data-view="library"]')).not.toBeNull();
});
