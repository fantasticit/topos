/**
 * 皮肤上传这条路曾经写完了状态机和 `applyAppearance`，但设置页不传皮肤、
 * 根节点也不挂壁纸——上传 jpg / png 之后状态变了，画面上什么都没有。
 * 判据落在**产线接线**（根节点标志 + 设置里能看见这张皮肤），不是色值。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { themePackFixture } from '../fixtures/theme-pack.js';

const pictured = themePackFixture('data:image/png;base64,aa', {
  appearance: 'dark',
  colors: {
    accent: '#E0B458',
    secondary: '#7A86D8',
    surface: '#171A2E',
    text: '#F0E6C8',
  },
});

afterEach(() => {
  cleanup();
  const root = document.documentElement;
  root.removeAttribute('data-bg-image');
  root.removeAttribute('data-bg-mask');
  root.removeAttribute('data-scheme');
  root.removeAttribute('data-skin');
  root.removeAttribute('data-native-style');
  root.style.removeProperty('background-image');
});

describe('用户皮肤接到产线', () => {
  it('设置里看得到这张图，根节点挂上壁纸', async () => {
    render(
      <App
        initial={{
          ...initialState(),
          overlay: 'settings',
          scheme: pictured.appearance,
          skin: pictured,
          skins: [pictured],
        }}
      />,
    );

    const root = document.documentElement;
    expect([root.dataset.bgImage, root.dataset.skin]).toEqual(['on', pictured.id]);
    expect(root.style.backgroundImage).toContain('data:image/png;base64,aa');
    // 设置页按需加载（`lazy-overlays.tsx`），要等它加载完。
    await waitFor(() =>
      expect(document.querySelector(`[data-current-skin="${pictured.id}"]`)).not.toBeNull(),
    );
    expect(document.querySelector(`[data-skin-option="${pictured.id}"]`)).not.toBeNull();
    const preview = document.querySelector(`[data-skin-preview="${pictured.id}"]`);
    expect(preview).not.toBeNull();
    expect((preview as HTMLElement).style.backgroundImage).toContain('data:image/png;base64,aa');
  });
});
