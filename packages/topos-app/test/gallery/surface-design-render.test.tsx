import { fireEvent, render, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SurfaceDesignGallery } from '@/../gallery/surface-design-preview.js';
import { designPreviewScenes } from '@/../gallery/design-preview-fixtures.js';

it.each(
  designPreviewScenes.flatMap((scene) =>
    (['light', 'dark'] as const).map((scheme) => [scene.id, scheme, scene] as const),
  ),
)('真实组件可挂载并操作选择器：%s / %s', async (_id, scheme, scene) => {
  const view = render(
    <SurfaceDesignGallery
      scenes={designPreviewScenes}
      initialEntry={scene.id}
      initialColorScheme={scheme}
    />,
  );
  try {
    const chooser = view.getByRole('combobox', { name: '预览状态' });
    chooser.focus();
    fireEvent.keyDown(chooser, { key: 'ArrowDown', keyCode: 40 });
    await waitFor(() => expect(chooser.getAttribute('aria-expanded')).toBe('true'));
    fireEvent.keyDown(chooser, { key: 'Escape', keyCode: 27 });
    await waitFor(() => expect(chooser.getAttribute('aria-expanded')).toBe('false'));
  } finally {
    view.unmount();
  }
});

it('编辑弹窗把初始焦点交给可编辑字段', async () => {
  const scene = designPreviewScenes.find((item) =>
    item.actions?.some((action) => {
      const dialog = item.dialogs?.[action.dialog ?? ''];
      return dialog?.blocks[0]?.control === 'input';
    }),
  )!;
  const action = scene.actions!.find((item) => item.dialog !== undefined)!;
  const view = render(
    <SurfaceDesignGallery scenes={designPreviewScenes} initialEntry={scene.id} />,
  );
  try {
    fireEvent.click(view.getByRole('button', { name: action.label }));
    const dialog = await view.findByRole('dialog');
    const input = dialog.querySelector<HTMLInputElement>('input:not([disabled])')!;
    await waitFor(() => expect(document.activeElement).toBe(input));
  } finally {
    view.unmount();
  }
});
