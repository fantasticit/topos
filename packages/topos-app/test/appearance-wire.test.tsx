/**
 * 皮肤上传这条路曾经写完了状态机和 `applyAppearance`，但设置页不传皮肤、
 * 根节点也不挂壁纸——上传 jpg / png 之后状态变了，画面上什么都没有。
 * 判据落在**产线接线**（根节点标志 + 设置里能看见这张皮肤），不是色值。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { userSkinOf } from '@/skin.js';

const pictured = userSkinOf('data:image/png;base64,aa', {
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
  it('设置里看得到这张图，根节点挂上壁纸', () => {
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
    expect([root.dataset.bgImage, root.dataset.skin, root.dataset.glass]).toEqual([
      'on',
      pictured.id,
      'on',
    ]);
    expect(root.style.backgroundImage).toContain('data:image/png;base64,aa');
    expect(document.querySelector(`[data-current-skin="${pictured.id}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-skin-option="${pictured.id}"]`)).not.toBeNull();
    const preview = document.querySelector(`[data-skin-preview="${pictured.id}"]`);
    expect(preview).not.toBeNull();
    expect((preview as HTMLElement).style.backgroundImage).toContain('data:image/png;base64,aa');
  });
});

describe('原生光影气泡接到产线', () => {
  it('设置里点气泡色点，根节点记下 bubble 且不挂壁纸', async () => {
    const user = userEvent.setup();
    render(<App initial={{ ...initialState(), overlay: 'settings' }} />);
    await user.click(document.querySelector('[data-native-style="bubble"]')!);
    const root = document.documentElement;
    expect([root.dataset.nativeStyle, root.dataset.skin, root.dataset.bgImage]).toEqual([
      'bubble',
      'native-bubble',
      'off',
    ]);
    expect(root.dataset.glass).toBe('on');
    /*
     * **这张 SVG 必须在产线 DOM 里，不是可以顺手删掉的装饰。**
     *
     * `tokens.css` 的 effect 层用 `filter: var(--glass-refraction)` 引它，而
     * `url(#id)` 引一个不存在的 id 时浏览器**不报错也不回退**——那一层就是什么都
     * 不画，全链路一个字都没有。所以这一条钉的是"定义真的渲染出来了"；
     * "CSS 引的 id 与这里定义的 id 对得上"那一半在 `glass-tokens.test.ts`。
     *
     * 它到底画不画得出东西，是真浏览器实测过的：Chromium（Windows 的 WebView2）
     * 上背景被扭成液态形状，WebKit（macOS Safari 26 实测）上不产生位移但也不更差。
     * 引擎矩阵与那次对照实验写在 `tokens.css` 里 effect 层规则的上方。
     */
    expect(document.getElementById('glass-distortion')).not.toBeNull();
    expect(document.querySelector('[data-glass-filter]')).not.toBeNull();
    const sider = document.querySelector('.ant-layout-sider [data-liquid-glass="true"]');
    const composer = document.querySelector('[data-composer][data-liquid-glass="true"]');
    expect(sider).not.toBeNull();
    expect(composer).not.toBeNull();
    for (const layer of ['effect', 'tint', 'shine', 'content'] as const) {
      expect(sider?.querySelector(`[data-glass-layer="${layer}"]`)).not.toBeNull();
      expect(composer?.querySelector(`[data-glass-layer="${layer}"]`)).not.toBeNull();
    }
  });
});
