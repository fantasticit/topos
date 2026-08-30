import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SummonCatalogPane } from '@/ui/SummonCatalog.js';
import { ExpertGrid } from '@/ui/ExpertGrid.js';
import { ExpertEditor } from '@/ui/ExpertEditor.js';
import { asSummonCatalog } from '@/ui/summon-catalog.js';
import { PluginServicesProvider } from '@/ui/PluginServices.js';
import { services } from './ports.js';
afterEach(cleanup);
const cards = asSummonCatalog({
  experts: [
    {
      id: 'a',
      lead: 'reviewer',
      displayName: 'Name',
      profession: 'Role',
      description: 'description',
      tags: ['one', 'two'],
      category: 'group',
      quickPrompts: ['first', 'second'],
      skills: ['a/skill'],
      avatar: 'me.png',
    },
    { id: 'b', lead: 'researcher' },
  ],
}).experts;
it('分类和搜索各自过滤，目录更新移除分类后回退全部', () => {
  const view = render(<SummonCatalogPane cards={cards} query="" />);
  fireEvent.click(view.container.querySelector('[data-summon-category="group"]')!);
  expect(view.container.querySelector('[data-summon-card="b"]')).toBeNull();
  view.rerender(<SummonCatalogPane cards={[cards[1]!]} query="" />);
  expect(view.container.querySelector('[data-summon-card="b"]')).not.toBeNull();
  view.rerender(<SummonCatalogPane cards={cards} query="no-match" />);
  expect(view.container.querySelector('[data-summon-empty]')).not.toBeNull();
});
it('详情默认开场与快捷开场都交给召唤端口并关闭详情', () => {
  const summon = vi.fn();
  const view = render(
    <PluginServicesProvider services={services}>
      <SummonCatalogPane cards={cards} query="" onSummon={summon} />
    </PluginServicesProvider>,
  );
  fireEvent.click(view.container.querySelector('[data-summon-card="a"]')!);
  fireEvent.click(document.querySelector('[data-summon-do="a"]')!);
  expect(summon).toHaveBeenCalledWith({ kind: 'expert', id: 'a' }, 'first');
  fireEvent.click(view.container.querySelector('[data-summon-card="a"]')!);
  fireEvent.click(document.querySelectorAll('[data-summon-prompt]')[1]!);
  expect(summon).toHaveBeenLastCalledWith({ kind: 'expert', id: 'a' }, 'second');
  expect(document.querySelector('[data-summon-detail]')).toBeNull();
});
it('缺少召唤端口时仍能检查详情，但不提供无效执行按钮', () => {
  const view = render(<SummonCatalogPane cards={cards} query="" />);
  fireEvent.click(view.container.querySelector('[data-summon-card="a"]')!);
  expect(document.querySelector('[data-summon-detail="a"]')).not.toBeNull();
  expect(document.querySelector('[data-summon-do]')).toBeNull();
});
it('专家配置列表覆盖空态、点击、键盘与非交互形态', () => {
  const open = vi.fn();
  const view = render(<ExpertGrid items={[]} />);
  expect(view.container.querySelector('[data-asset-id]')).toBeNull();
  view.rerender(
    <ExpertGrid
      items={[{ name: 'reviewer', description: 'description' }, { name: 'external' }]}
      onOpen={open}
    />,
  );
  const rows = view.container.querySelectorAll('[data-asset-id]');
  fireEvent.click(rows[0]!);
  fireEvent.keyDown(rows[1]!, { key: 'Enter' });
  fireEvent.keyDown(rows[1]!, { key: ' ' });
  fireEvent.keyDown(rows[0]!, { key: 'Escape' });
  expect(open.mock.calls).toEqual([['reviewer'], ['external'], ['external']]);
  view.rerender(<ExpertGrid items={[{ name: 'external' }]} />);
  expect(view.container.querySelector('[data-asset-id]')?.getAttribute('role')).toBeNull();
});
it('源码编辑通过显式控件端口写回，保存失败不关闭', async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error('write failed'))
    .mockResolvedValueOnce(undefined);
  const close = vi.fn();
  const disposed = vi.fn();
  const sourceEditor = {
    mount(container: HTMLElement, input: { text: string; onChange(text: string): void }) {
      const editor = document.createElement('textarea');
      editor.value = input.text;
      editor.oninput = () => input.onChange(editor.value);
      container.append(editor);
      return { update: vi.fn(), dispose: disposed };
    },
  };
  render(
    <ExpertEditor
      name="reviewer"
      body='{"name":"reviewer","description":"description","tools":["read"],"prompt":"body"}'
      services={{ sourceEditor }}
      onSave={save}
      onClose={close}
    />,
  );
  fireEvent.click(document.querySelector('[data-asset-mode="source"]')!);
  fireEvent.input(document.querySelector('textarea')!, { target: { value: 'changed' } });
  fireEvent.click(document.querySelector('[data-asset-save]')!);
  await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('[data-asset-save]')!);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(save).toHaveBeenLastCalledWith('changed');
  cleanup();
  expect(disposed).toHaveBeenCalledOnce();
});
