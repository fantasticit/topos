import { act } from '@testing-library/react';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { expect, it, vi } from 'vitest';

import { activateUi, owner } from '@/ui/index.js';

it('服务页签经插件入口挂载，配置读取不经过App管理端口', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const tab = registry.list('panes.tab')[0];
  expect(tab).toBeDefined();
  const call = vi.fn(async () => ({ version: 1, servers: [] }));
  const container = document.createElement('div');
  let dispose: void | (() => void) | { update(input: unknown): void; dispose(): void };
  await act(async () => {
    dispose = tab?.mount(container, {}, { owner, services: { control: { call } } });
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-mcp.list');
  await act(async () => {
    if (typeof dispose === 'function') {
      dispose();
    } else {
      dispose?.dispose();
    }
  });
  expect(container.childElementCount).toBe(0);
});
