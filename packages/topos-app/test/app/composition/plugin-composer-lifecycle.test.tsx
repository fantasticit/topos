import { useEffect } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginComposerToolbar } from '@/app/composition/PluginComposerToolbar.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';
import {
  ComposerToolbarProvider,
  ComposerToolbarSlot,
} from '@/features/conversation/ui/composer/composer-toolbar-context.js';

const probe = vi.hoisted(() => ({ mounted: vi.fn(), disposed: vi.fn(), presented: vi.fn() }));
vi.mock('@/app/routing/PluginSurfaceHost.js', () => ({
  PluginSurfaceHost: ({ presented }: { presented: boolean }) => {
    useEffect(() => {
      probe.mounted();
      return probe.disposed;
    }, []);
    useEffect(() => probe.presented(presented), [presented]);
    return null;
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const catalog = pluginCatalogRowsOf([
  {
    id: '@fixture/owner',
    version: '1',
    digest: 'd',
    source: 'bundled',
    state: 'active',
    capability: { title: '示例扩展', description: '', icon: null },
    controls: [],
    surfaces: [
      {
        id: 'extra',
        title: '扩展入口',
        icon: 'folder',
        slot: 'composer-addon',
        layout: 'popover',
        lifecycle: 'runtime',
        execution: 'embedded',
      },
    ],
  },
]);
const bridge = { call: vi.fn(async () => null) };
function Harness({ sessionId, workspaceId }: { sessionId: string; workspaceId: string }) {
  return (
    <ComposerToolbarProvider>
      <form>
        <ComposerPlus />
        <ComposerToolbarSlot />
        <PluginComposerToolbar
          catalog={catalog}
          bridge={bridge}
          conversation={{ sessionId, title: '', pulse: 0, phase: 'idle' }}
          workspace={{ id: workspaceId, name: workspaceId }}
        />
      </form>
    </ComposerToolbarProvider>
  );
}
it.each(['session', 'workspace'])(
  '切换 %s 关闭交互浮层并通知隐藏，保留已就绪的承载器',
  async (scope) => {
    const view = render(<Harness sessionId="first" workspaceId="one" />);
    fireEvent.click(view.getByRole('button', { name: '添加' }));
    fireEvent.click(await view.findByRole('button', { name: '扩展入口' }));
    await waitFor(() => expect(probe.presented).toHaveBeenLastCalledWith(true));
    view.rerender(
      <Harness
        sessionId={scope === 'session' ? 'second' : 'first'}
        workspaceId={scope === 'workspace' ? 'two' : 'one'}
      />,
    );
    await waitFor(() => expect(probe.presented).toHaveBeenLastCalledWith(false));
    expect(probe.disposed).not.toHaveBeenCalled();
    expect(probe.mounted).toHaveBeenCalledTimes(1);
  },
);

it('浮层内 Escape 关闭交互并把焦点还给可见的添加入口', async () => {
  const view = render(<Harness sessionId="first" workspaceId="one" />);
  const add = view.getByRole('button', { name: '添加' });
  fireEvent.click(add);
  fireEvent.click(await view.findByRole('button', { name: '扩展入口' }));
  await waitFor(() => expect(probe.presented).toHaveBeenLastCalledWith(true));
  const close = view.getByRole('button', { name: '关闭扩展入口' });
  fireEvent.keyDown(close, { key: 'Escape' });
  await waitFor(() => expect(probe.presented).toHaveBeenLastCalledWith(false));
  expect(document.activeElement).toBe(add);
});
