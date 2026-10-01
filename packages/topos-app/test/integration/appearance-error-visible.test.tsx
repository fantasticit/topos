/**
 * Wire：外观保存失败要**在界面上**看得见。
 *
 * 钩子那一侧已经把失败交出去了（`appearance-push-failure.test.tsx`），但接线漏掉
 * 一样等于无声——这正是本仓库反复栽的那类账（有实现、有用例、没人调）。
 * 判据是已有的错误出口结构标志 `data-host-error`，不断言文案。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { userSkinOf } from '@/shared/theme/skin.js';
import { createAppearanceFakeHost } from '../fake-host.js';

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
  root.style.removeProperty('background-image');
});

describe('外观存不下去要看得见', () => {
  it('宿主拒了 skin.save，界面上出现错误出口', async () => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.skin.save') {
        throw new Error('宿主通道已断开。');
      }
      return original(method, params);
    };

    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          overlay: 'settings',
          scheme: pictured.appearance,
          skin: pictured,
          skins: [],
        }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-host-error]')).not.toBeNull();
    });
  });
});
