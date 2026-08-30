import { act, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiExtensionRegistry, type UiTextEditorInput } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

it('技能页从slot挂载，读取正文、通过源码端口编辑后保存到工作区', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const choices = await registry.keyed('mention.source', 'skill')?.query?.(
    { query: 'amp', workspaceId: 'w1' },
    {
      owner,
      services: { control: { call: async () => [{ name: 'sample' }, { name: 'other' }] } },
    },
  );
  expect(choices?.map((item) => item.id)).toEqual(['sample']);
  const call = vi.fn(async (method: string) =>
    method.endsWith('.list') ? [{ name: 'sample' }] : { body: '# original' },
  );
  let editorInput: UiTextEditorInput | undefined;
  const disposeEditor = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  let dispose: void | (() => void) | { update(input: unknown): void; dispose(): void };
  await act(async () => {
    dispose = registry.list('panes.tab')[0]?.mount(
      container,
      { workspaceId: 'w1' },
      {
        owner,
        services: {
          control: { call },
          sourceEditor: {
            mount(_node, input) {
              editorInput = input;
              return { update: vi.fn(), dispose: disposeEditor };
            },
          },
        },
      },
    );
  });
  fireEvent.click(container.querySelector('[data-asset-id="sample"]')!);
  await waitFor(() =>
    expect(document.querySelector('[data-asset-editor="sample"]')).not.toBeNull(),
  );
  fireEvent.click(document.querySelector('[data-asset-mode="source"]')!);
  await waitFor(() => expect(editorInput).toBeDefined());
  act(() => editorInput?.onChange('# changed'));
  fireEvent.click(document.querySelector('[data-asset-save="sample"]')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('@topos/plugin-skill.write', {
      workspaceId: 'w1',
      name: 'sample',
      body: '# changed',
    }),
  );
  await act(async () => {
    if (typeof dispose === 'function') {
      dispose();
    } else {
      dispose?.dispose();
    }
  });
  expect(disposeEditor).toHaveBeenCalled();
  expect(container.childElementCount).toBe(0);
  container.remove();
});
