import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createUiServices } from '@/ui-services.js';

it('源码控件按行保真并释放编辑器', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const editor = createUiServices(undefined, () => undefined)('fixture').sourceEditor;
  expect(editor).toBeDefined();
  const input = { text: '---\nname: sample\n---\n\n# title', label: '源码', onChange: vi.fn() };
  let handle: ReturnType<NonNullable<typeof editor>['mount']> | undefined;
  await act(async () => {
    handle = editor?.mount(container, input);
  });
  expect(container.querySelector('[data-asset-source]')?.getAttribute('data-asset-source')).toBe(
    input.text,
  );
  await act(async () => {
    handle?.update({ ...input, text: '  indented\n\nnext' });
  });
  expect(container.querySelector('[data-asset-source]')?.getAttribute('data-asset-source')).toBe(
    '  indented\n\nnext',
  );
  await act(async () => {
    handle?.dispose();
    handle?.dispose();
  });
  expect(container.childElementCount).toBe(0);
  expect(() => handle?.update(input)).toThrow();
  container.remove();
});
