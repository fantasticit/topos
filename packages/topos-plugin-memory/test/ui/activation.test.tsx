import { act } from '@testing-library/react';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { expect, it, vi } from 'vitest';

import { activateUi, owner } from '@/ui/index.js';

it('记忆设置独立挂载并使用当前工作区与插件专属控制面', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const section = registry.list('settings.section')[0];
  expect(section).toBeDefined();
  const call = vi.fn(async (_method: string) => ({ records: [], proposals: [], problems: [] }));
  const container = document.createElement('div');
  let dispose: void | (() => void) | { update(input: unknown): void; dispose(): void };
  await act(async () => {
    dispose = section?.mount(
      container,
      { workspaceId: 'w1' },
      { owner, services: { control: { call } } },
    );
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-memory.list', {
    scope: 'workspace',
    workspaceId: 'w1',
    includeProblems: true,
  });
  expect(call.mock.calls.every(([method]) => method.startsWith(`${owner}.`))).toBe(true);
  await act(async () => {
    if (typeof dispose === 'function') {
      dispose();
    } else {
      dispose?.dispose();
    }
  });
  expect(container.childElementCount).toBe(0);
});
