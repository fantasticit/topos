import { act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiAvatar } from '@/ui-avatar.js';
import { createUiServices } from '@/ui-services.js';
import type { UiCatalog } from '@topos/ui-extension';

it('多个提供方经 JSON 传输后，未匹配的空结果不阻止有效头像加载', async () => {
  const url = 'data:image/png;base64,Yg==';
  const call = vi.fn(
    async () =>
      JSON.parse(
        JSON.stringify([
          { owner: '@fixture/expert', items: { url } },
          { owner: '@fixture/team', items: null },
        ]),
      ) as unknown,
  );
  const services = createUiServices({ call } as never, vi.fn())('@fixture/expert');
  const node = document.createElement('div');
  document.body.append(node);
  let handle!: ReturnType<ReturnType<typeof createUiAvatar>['mount']>;
  try {
    await act(async () => {
      handle = services.avatar!.mount(node, { agent: 'expert', icon: 'bot', tone: 'blue' });
    });
    await waitFor(() => expect(node.querySelector('img')?.getAttribute('src')).toBe(url));
    expect(call).toHaveBeenCalledWith('plugin.catalog', {
      group: 'avatar',
      params: { agent: 'expert' },
    });
  } finally {
    await act(async () => handle?.dispose());
    node.remove();
  }
});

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
