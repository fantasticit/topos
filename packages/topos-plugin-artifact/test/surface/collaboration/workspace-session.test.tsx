import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { CollaborationWorkspace } from '@/surface/collaboration/CollaborationWorkspace.js';

afterEach(cleanup);

it('切换账号后忽略上一账号尚未返回的页面内容', async () => {
  const firstPage = {
    id: 'page-a',
    title: '私有页面',
    version: 1,
    role: 'owner',
    files: { 'index.html': '<main>账号 A 私有内容</main>' },
  };
  let account: 'a' | 'b' = 'a';
  let finishOldRead: ((value: unknown) => void) | undefined;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return account === 'a' ? [firstPage] : [];
      }
      if (method === 'collab.invitations') {
        return [];
      }
      if (method === 'collab.page') {
        return new Promise((resolve) => {
          finishOldRead = resolve;
        });
      }
      if (method === 'collab.disconnect') {
        account = 'b';
        return null;
      }
      return [];
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开私有页面' }));
  await waitFor(() => expect(finishOldRead).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: '退出协作账号' }));
  fireEvent.change(await screen.findByRole('textbox', { name: '服务地址' }), {
    target: { value: 'http://127.0.0.1:8787' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: '邮箱' }), {
    target: { value: 'b@localhost' },
  });
  fireEvent.change(screen.getByLabelText('口令'), { target: { value: 'long-secret-b' } });
  fireEvent.click(screen.getByRole('button', { name: '登录' }));
  await screen.findByRole('button', { name: '退出协作账号' });
  await act(async () => finishOldRead?.(firstPage));
  expect(screen.queryByRole('heading', { name: '私有页面' })).toBeNull();
  expect(screen.queryByTitle('页面预览')).toBeNull();
});
