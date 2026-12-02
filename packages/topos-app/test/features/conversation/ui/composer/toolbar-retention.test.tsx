import { PluginComposerToolbar } from '@/app/composition/PluginComposerToolbar.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';
import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ComposerToolbarSlot,
  ComposerMenuSlot,
  ComposerToolbarProvider,
  useComposerToolbar,
} from '@/features/conversation/ui/composer/composer-toolbar-context.js';

vi.mock('@/app/routing/PluginSurfaceHost.js', () => ({ PluginSurfaceHost: () => null }));
afterEach(cleanup);
it('添加菜单开关移动同一扩展挂载点，保留状态且不卸载扩展', () => {
  const disposed = vi.fn();
  const mounted = vi.fn();
  function Extension() {
    const [draft, setDraft] = useState('');
    useEffect(() => {
      mounted();
      return disposed;
    }, []);
    return <input aria-label="扩展草稿" value={draft} onChange={(e) => setDraft(e.target.value)} />;
  }
  function Harness() {
    const [open, setOpen] = useState(false);
    const { menuTarget } = useComposerToolbar();
    return (
      <>
        <button onClick={() => setOpen((value) => !value)}>切换菜单</button>
        {open ? <ComposerMenuSlot /> : null}
        {menuTarget ? createPortal(<Extension />, menuTarget) : null}
      </>
    );
  }
  const view = render(
    <ComposerToolbarProvider>
      <Harness />
    </ComposerToolbarProvider>,
  );
  fireEvent.click(view.getByRole('button'));
  const editor = view.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(editor, { target: { value: '待处理的扩展草稿' } });
  fireEvent.click(view.getByRole('button'));
  expect(view.queryByRole('textbox')).toBeNull();
  expect(disposed).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button'));
  expect(view.getByRole('textbox')).toBe(editor);
  expect(editor.value).toBe('待处理的扩展草稿');
  expect(mounted).toHaveBeenCalledTimes(1);
});

it('真实目录声明贯穿到输入工具栏与添加菜单，未知进度不伪造用量', async () => {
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
          id: 'meter',
          title: '状态入口',
          icon: 'circle',
          slot: 'composer-addon',
          layout: 'popover',
          lifecycle: 'runtime',
          composerTrigger: 'status',
        },
        {
          id: 'extra',
          title: '扩展入口',
          icon: 'folder',
          slot: 'composer-addon',
          layout: 'popover',
          lifecycle: 'runtime',
        },
      ],
    },
  ]);
  const view = render(
    <ComposerToolbarProvider>
      <ComposerPlus />
      <ComposerToolbarSlot />
      <PluginComposerToolbar catalog={catalog} bridge={{ call: vi.fn(async () => null) }} />
    </ComposerToolbarProvider>,
  );
  const toolbar = view.container.querySelector('[data-composer-input-actions]')!;
  expect(toolbar.querySelector('[data-composer-addon-trigger="meter"]')).not.toBeNull();
  expect(toolbar.querySelector('[data-addon-progress]')).toBeNull();
  expect(toolbar.querySelector('[data-composer-addon-trigger="extra"]')).toBeNull();
  fireEvent.click(view.getByRole('button', { name: '添加' }));
  const action = await view.findByRole('button', { name: '扩展入口' });
  fireEvent.click(action);
  expect(action.getAttribute('aria-expanded')).toBe('true');
});
