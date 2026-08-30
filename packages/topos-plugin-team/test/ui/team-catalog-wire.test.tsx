import { act } from 'react';
import { expect, it, vi } from 'vitest';
import type { UiMountHandle } from '@topos/ui-extension';
import { mountTeamCatalog } from '@/ui/team-catalog-mount.js';
import { owner } from '@/ui/projection.js';

it('团队目录消费控制面的具名列表并以当前工作区读取团章', async () => {
  const call = vi.fn(async (method: string) =>
    method.endsWith('.team-list')
      ? { names: ['review'], builtin: [], displays: {} }
      : { name: 'review', body: '# review' },
  );
  const container = document.createElement('div');
  let handle: UiMountHandle | undefined;
  try {
    await act(async () => {
      handle = mountTeamCatalog(
        container,
        { workspaceId: 'w' },
        {
          owner,
          services: { control: { call } },
        },
      ) as UiMountHandle;
    });
    const card = container.querySelector<HTMLElement>('[data-asset-id="review"]');
    expect(card).not.toBeNull();
    await act(async () => {
      card?.click();
    });
    expect(call).toHaveBeenCalledWith(`${owner}.team-read`, { workspaceId: 'w', name: 'review' });
  } finally {
    await act(async () => {
      handle?.dispose();
    });
  }
});
