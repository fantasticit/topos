import { act, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { mountDraftPreview } from '@/gallery/surface-draft-host.js';
import { loadDraftEntries, type DraftEntry } from '@/gallery/surface-draft-loader.js';

it('初稿通过真实壳挂载，不因缺少宿主偏好响应而崩溃', async () => {
  document.body.innerHTML = '<div id="root"></div>';
  const entries: DraftEntry[] = [
    {
      key: 'local-preview',
      module: {
        previewEntryUrl: `${location.origin}/gallery/local-preview.js`,
        previewScenes: [
          { view: 'settings', title: '工作偏好', placement: 'settings', icon: 'book-open' },
        ],
        mountPluginSurface: () => () => undefined,
      },
    },
  ];
  let dispose: (() => void) | undefined;
  await act(async () => {
    dispose = mountDraftPreview(entries);
  });
  try {
    await waitFor(() => {
      expect(document.querySelector('[data-shell]')).not.toBeNull();
      expect(document.querySelector('[aria-modal="true"]')).toBeNull();
      expect(document.getElementById('root')?.inert).not.toBe(true);
    });
  } finally {
    await act(async () => dispose?.());
  }
});

it('每个声明的初稿都可挂载交互内容，且亮暗主题均可销毁', async () => {
  const entries = await loadDraftEntries();
  let mounted = 0;
  for (const scheme of ['light', 'dark']) {
    document.documentElement.dataset.scheme = scheme;
    for (const entry of entries) {
      for (const scene of entry.module.previewScenes) {
        const target = document.createElement('div');
        document.body.append(target);
        let dispose: (() => void) | undefined;
        try {
          await act(async () => {
            dispose = entry.module.mountPluginSurface(target, undefined, scene.view);
          });
          await waitFor(() => {
            expect(target.childElementCount).toBeGreaterThan(0);
            expect(target.querySelector('button,input,textarea,[role=combobox]')).not.toBeNull();
          });
          mounted += 1;
        } finally {
          await act(async () => dispose?.());
          target.remove();
        }
      }
    }
  }
  expect(mounted).toBe(
    entries.reduce((count, entry) => count + entry.module.previewScenes.length, 0) * 2,
  );
});
