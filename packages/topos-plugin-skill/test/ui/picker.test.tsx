import { act, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

it('加号入口读取插件技能并插入引用，不覆盖现有草稿', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const picker = registry.list('composer.plus')[0];
  expect(picker).toBeDefined();
  const node = document.createElement('div');
  document.body.append(node);
  const insertReference = vi.fn();
  const close = vi.fn();
  let dispose = () => {};
  await act(async () => {
    const handle = picker!.mount(
      node,
      { workspaceId: 'w', close },
      {
        owner,
        services: {
          control: { call: async () => [{ name: 'a', description: 'd' }] },
          navigation: {
            insertReference,
            compose: vi.fn(),
            openRoute: vi.fn(),
            openSettings: vi.fn(),
          },
        },
      },
    );
    dispose = typeof handle === 'function' ? handle : () => handle?.dispose();
  });
  await waitFor(() => expect(node.querySelector('[data-asset-id="a"]')).not.toBeNull());
  fireEvent.click(node.querySelector('[data-asset-id="a"]')!);
  expect(insertReference).toHaveBeenCalledWith({ kind: 'skill', id: 'a', label: 'a' });
  expect(close).toHaveBeenCalledTimes(1);
  await act(async () => dispose());
  node.remove();
});
