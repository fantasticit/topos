import { act, fireEvent } from '@testing-library/react';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { expect, it, vi } from 'vitest';

import { activateUi, owner } from '@/ui/index.js';

it('输入区贡献使用作用域标识读取自己的用量控制面', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  expect(registry.list('composer.action', 'session-maybe')).toHaveLength(0);
  const action = registry.list('composer.action', 'session')[0];
  const container = document.createElement('div');
  document.body.append(container);
  const call = vi.fn(async () => ({ estimatedTokens: 10, limitTokens: 100, parts: [] }));
  let dispose: void | (() => void) | { update(input: unknown): void; dispose(): void };
  await act(async () => {
    dispose = action?.mount(
      container,
      { workspaceId: 'w1', sessionId: 's1' },
      { owner, services: { control: { call } } },
    );
  });
  const trigger = container.querySelector('[data-context-usage-trigger]');
  if (trigger === null) {
    throw new Error('没有用量入口');
  }
  await act(async () => {
    fireEvent.click(trigger);
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-context.usage', {
    workspaceId: 'w1',
    sessionId: 's1',
  });
  await act(async () => {
    if (typeof dispose === 'function') {
      dispose();
    } else {
      dispose?.dispose();
    }
  });
  container.remove();
});
