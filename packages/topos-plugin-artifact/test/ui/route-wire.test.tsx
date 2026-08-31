import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';

import { activateUi, owner } from '@/ui/index.js';

afterEach(cleanup);

describe('资料库插件注册接线', () => {
  it('发布事件与轮次末尾座位同时注册，移除插件释放全部入口', async () => {
    const registry = createUiExtensionRegistry();
    const dispose = await registry.activate(owner, activateUi);
    expect(registry.keyed('transcript.row', 'artifact.published')?.project).toBeTypeOf('function');
    expect(registry.list('transcript.turnTail').map((item) => item.owner)).toEqual([owner]);
    dispose();
    expect(registry.list('transcript.turnTail')).toEqual([]);
    expect(registry.list('nav.item')).toEqual([]);
  });

  it('插件自己的页面读取跨空间目录、保留交付状态并按来源揭示文件', async () => {
    const registry = createUiExtensionRegistry();
    await registry.activate(owner, activateUi);
    const route = registry.list('panes.route')[0];
    expect(route).toBeDefined();
    const call = vi.fn(async (method: string) =>
      method.endsWith('.search-all')
        ? [{ id: 'a', name: 'report.md', workspaceId: 'w2', delivered: false }]
        : undefined,
    );
    const container = document.createElement('div');
    document.body.append(container);
    let dispose: ReturnType<NonNullable<typeof route>['mount']>;
    await act(async () => {
      dispose = route?.mount(container, {}, { owner, services: { control: { call } } });
    });
    try {
      await waitFor(() => expect(container.querySelector('[data-library-id="a"]')).not.toBeNull());
      expect(
        container.querySelector('[data-library-id="a"]')?.getAttribute('data-library-delivered'),
      ).toBe('gone');
      fireEvent.click(container.querySelector('[data-library-reveal="a"]') as Element);
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(`${owner}.reveal`, { id: 'a', workspaceId: 'w2' }),
      );
    } finally {
      await act(async () => {
        if (typeof dispose === 'function') {
          dispose();
        } else {
          dispose?.dispose();
        }
      });
      container.remove();
      await registry.disposeOwner(owner);
    }
  });
});
