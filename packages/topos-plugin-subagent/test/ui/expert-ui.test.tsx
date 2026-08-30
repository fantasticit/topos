import { act, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiExtensionRegistry, type UiMountHandle } from '@topos/ui-extension';
import { registerExpertUi } from '@/ui/expert-ui.js';
const owner = '@topos/plugin-subagent';
it('专家引用查询过滤并导航，真正路由读取编辑保存通过同owner控制', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, registerExpertUi);
  const call = vi.fn(async (method: string) =>
    method.endsWith('expert-list')
      ? ['reviewer', { name: 'engineer', description: 'desc' }, null, {}]
      : { name: 'reviewer', body: '{}' },
  );
  const openRoute = vi.fn();
  const services = {
    control: { call },
    navigation: { openRoute, openSettings: vi.fn(), compose: vi.fn() },
  };
  const context = { owner, services };
  const source = registry.keyed('mention.source', 'expert')!;
  expect(await source.query!({ query: 'review', workspaceId: 'w' }, context)).toEqual([
    { id: 'reviewer', label: 'reviewer' },
  ]);
  expect(await source.query!({ query: 'engineer', workspaceId: 'w' }, context)).toEqual([
    { id: 'engineer', label: 'engineer', description: 'desc' },
  ]);
  await source.open!({ id: 'reviewer', label: 'reviewer' }, context);
  expect(openRoute).toHaveBeenCalledWith(`plugin:${owner}:expert`, { name: 'reviewer' });
  const node = document.createElement('div');
  document.body.append(node);
  let handle: UiMountHandle | undefined;
  await act(async () => {
    handle = registry
      .list('panes.route')[0]!
      .mount(
        node,
        { workspaceId: 'w', parameters: { name: 'reviewer' } },
        context,
      ) as UiMountHandle;
  });
  await waitFor(() =>
    expect(document.querySelector('[data-asset-save="reviewer"]')).not.toBeNull(),
  );
  fireEvent.click(document.querySelector('[data-asset-save="reviewer"]')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(`${owner}.expert-write`, {
      workspaceId: 'w',
      name: 'reviewer',
      body: '{}',
    }),
  );
  expect(openRoute).toHaveBeenLastCalledWith('connectors');
  await act(async () => handle?.dispose());
  node.remove();
});
