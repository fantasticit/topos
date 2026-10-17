import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { LoginPane } from '@/surface/collaboration/CollaborationPanels.js';

afterEach(cleanup);

it('连接失败保留可修正的地址与邮箱，清空口令并可返回', async () => {
  const onBack = vi.fn();
  render(
    <LoginPane
      client={{ callControl: async () => Promise.reject(new TypeError('fetch failed')) }}
      onConnected={() => undefined}
      onBack={onBack}
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: '服务地址' }), {
    target: { value: 'http://127.0.0.1:8787' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: '邮箱' }), {
    target: { value: 'review@localhost' },
  });
  fireEvent.change(screen.getByLabelText('口令'), { target: { value: 'temporary-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '登录' }));
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '服务地址' }).value).toBe(
    'http://127.0.0.1:8787',
  );
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '邮箱' }).value).toBe(
    'review@localhost',
  );
  expect((screen.getByLabelText('口令') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '返回我的文件' }));
  expect(onBack).toHaveBeenCalledOnce();
});
