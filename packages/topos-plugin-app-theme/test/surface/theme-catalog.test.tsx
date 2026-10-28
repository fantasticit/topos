// @vitest-environment jsdom
import { act } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { controlSchemeOf, mountAppearanceSurface } from '@/surface/standalone.js';

const SNAPSHOT = {
  appearance: {
    scheme: 'light',
    font: 'system-ui',
    typeSize: 14,
    monoFont: 'monospace',
    codeSize: 13,
    motion: 'system',
    fontSmoothing: true,
    themeId: 'clear',
  },
  themePacks: [
    {
      id: 'clear',
      name: '清晰',
      origin: 'native',
      appearance: 'light',
      colors: { surface: '#FFFFFF', text: '#202024', secondary: '#E8E8EC' },
    },
    {
      id: 'paper',
      name: '纸张',
      origin: 'builtin',
      appearance: 'light',
      colors: { surface: '#F5F0E7', text: '#342B20', secondary: '#E5D7C3' },
    },
  ],
} as const;

function fakeClient() {
  return {
    call: vi.fn(async (method: string) => {
      if (method === 'appearance.tokens') {
        return SNAPSHOT;
      }
      return undefined;
    }),
    callControl: vi.fn(async () => undefined),
    close: vi.fn(),
  } as unknown as PluginSurfaceClient;
}

let unmount: (() => void) | undefined;

beforeAll(() => {
  (
    globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => unmount?.());
  unmount = undefined;
  document.body.innerHTML = '';
});

async function mount() {
  const element = document.createElement('div');
  element.dataset.pluginSurfaceRoot = 'appearance-settings';
  document.body.append(element);
  const client = fakeClient();
  await act(async () => {
    unmount = await mountAppearanceSurface(element, client);
  });
  await vi.waitFor(() => {
    expect(element.querySelectorAll('[data-theme-option]')).toHaveLength(2);
  });
  return { client, element };
}

describe('应用主题目录', () => {
  it('宿主根主题尚未同步时，embedded 用宿主档位、独立页用当前设置作回退', () => {
    expect(controlSchemeOf(true, 'light', 'dark')).toBe('light');
    expect(controlSchemeOf(false, 'light', 'dark')).toBe('dark');
  });

  it('主题模式包含浅色、深色和跟随系统，并以持久化偏好标记选中项', async () => {
    const { element } = await mount();

    expect(element.querySelectorAll('[data-scheme-option]')).toHaveLength(3);
    expect(element.querySelectorAll('[data-scheme-preview]')).toHaveLength(3);
    expect(
      element.querySelector('[data-scheme-option="light"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(element.querySelector('[data-theme-section="scheme"] .ant-segmented')).toBeNull();
  });

  it('主题网格只收主题与图片创建，安装主题包留在分区动作位', async () => {
    const { element } = await mount();
    const catalog = element.querySelector('[data-theme-catalog]');

    expect(catalog).not.toBeNull();
    expect(catalog?.querySelectorAll('[data-theme-option]')).toHaveLength(2);
    expect(catalog?.querySelector('[data-theme-create-from-image]')).not.toBeNull();
    expect(catalog?.querySelector('[data-theme-install-package]')).toBeNull();
    expect(element.querySelector('[data-theme-install-package]')).not.toBeNull();
    expect(element.querySelector('[data-theme-option="clear"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('embedded 挂载继承宿主主题，不关闭宿主持有的连接', async () => {
    const { client, element } = await mount();

    expect(element.querySelector('[data-appearance-theme-context="host"]')).not.toBeNull();
    act(() => unmount?.());
    unmount = undefined;
    expect(client.close).not.toHaveBeenCalled();
  });
});
