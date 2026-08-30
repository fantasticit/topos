// @vitest-environment jsdom
import { act, createElement, useContext, type ContextType } from 'react';
import { ConfigProvider, theme } from 'antd';
import { expect, it, vi } from 'vitest';
import { createUiAntdRoot } from '@/antd.js';
import type { UiAppearance, UiAppearanceSnapshot } from '@/appearance.js';
import { surfaceOf } from '@/theme.js';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('独立根消费外观快照、随主题切换更新，并在卸载后释放订阅', async () => {
  let snapshot = {
    scheme: 'dark',
    typeSize: 18,
    surface: surfaceOf('dark'),
  } as UiAppearanceSnapshot;
  const listeners = new Set<() => void>();
  const appearance: UiAppearance = {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    apply: vi.fn(),
    importImage: async () => undefined,
  };
  let observed: ContextType<typeof ConfigProvider.ConfigContext>;
  function Probe() {
    observed = useContext(ConfigProvider.ConfigContext);
    return null;
  }
  const root = createUiAntdRoot(document.createElement('div'), appearance);
  await act(async () => root.render(createElement(Probe)));
  expect(observed!.theme?.algorithm).toBe(theme.darkAlgorithm);
  expect(observed!.theme?.token?.fontSize).toBe(snapshot.typeSize);
  expect(observed!.theme?.token?.colorBgContainer).toBe(snapshot.surface?.card);
  expect(listeners.size).toBe(1);
  await act(async () => {
    snapshot = { ...snapshot, scheme: 'light', typeSize: 16 };
    for (const listener of listeners) {
      listener();
    }
  });
  expect(observed!.theme?.algorithm).toBe(theme.defaultAlgorithm);
  expect(observed!.theme?.token?.fontSize).toBe(snapshot.typeSize);
  await act(async () => root.unmount());
  expect(listeners.size).toBe(0);
});

it('没有外观服务时仍可挂载与释放', async () => {
  const container = document.createElement('div');
  const root = createUiAntdRoot(container);
  await act(async () => root.render(createElement('input', { type: 'checkbox' })));
  expect(container.querySelector('input')).not.toBeNull();
  await act(async () => root.unmount());
  expect(container.childElementCount).toBe(0);
});
