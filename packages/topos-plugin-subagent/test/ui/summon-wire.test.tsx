import { act, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

it('真实菜单贡献能读取目录、准备会话并选择当前owner专家', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const menu = registry.list('composer.plus').find((entry) => entry.id === `${owner}:picker`)!;
  const node = document.createElement('div');
  document.body.append(node);
  const call = vi.fn(async (method: string) =>
    method.endsWith('.list')
      ? {
          experts: [
            { id: 'specialist', lead: 'agent', members: ['agent'], skills: [], source: 'package' },
          ],
        }
      : {},
  );
  const ensure = vi.fn(async () => ({ workspaceId: 'w', sessionId: 's' }));
  const close = vi.fn();
  let dispose = () => {};
  await act(async () => {
    const mounted = menu.mount(
      node,
      { workspaceId: 'w', close },
      { owner, services: { control: { call }, sessions: { ensure } } },
    );
    dispose = typeof mounted === 'function' ? mounted : () => mounted?.dispose();
  });
  await waitFor(() => expect(node.querySelector('[data-summon-id="specialist"]')).not.toBeNull());
  fireEvent.click(node.querySelector('[data-summon-id="specialist"]')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(`${owner}.select`, {
      workspaceId: 'w',
      sessionId: 's',
      kind: 'expert',
      id: 'specialist',
    }),
  );
  expect(close).toHaveBeenCalledTimes(1);
  await act(async () => dispose());
  node.remove();
});
