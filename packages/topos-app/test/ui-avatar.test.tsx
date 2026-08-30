import { act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiAvatar } from '@/ui-avatar.js';
import type { UiCatalog } from '@topos/ui-extension';

it('头像从公开资源目录获取，切换身份后忽略迟到的旧图片，释放后移除DOM', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const query = vi.fn(async (_group: string, params?: Readonly<Record<string, unknown>>) => [
    {
      owner: 'fixture',
      items: params?.agent === 'old' ? await pending : { url: 'data:image/png;base64,Yg==' },
    },
  ]);
  const catalog = { query } as unknown as UiCatalog;
  const node = document.createElement('div');
  document.body.append(node);
  let handle!: ReturnType<ReturnType<typeof createUiAvatar>['mount']>;
  await act(async () => {
    handle = createUiAvatar(catalog).mount(node, { agent: 'old', icon: 'bot', tone: 'blue' });
  });
  await act(async () => {
    handle.update({ agent: 'new', icon: 'bot', tone: 'blue' });
  });
  await waitFor(() =>
    expect(node.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,Yg=='),
  );
  await act(async () => {
    finish({ url: 'data:image/png;base64,YQ==' });
  });
  expect(node.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,Yg==');
  await act(async () => {
    handle.dispose();
  });
  expect(node.childElementCount).toBe(0);
  node.remove();
});
